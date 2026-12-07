import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { MS_PER_SECOND } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import { withDefaults } from '../settings.ts';
import { HTTP_DEFAULTS, type HttpSettings } from './defaults.ts';

/** What an orchestrator, or Ctrl-C, sends to ask for a stop. */
const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

/**
 * How often a drain closes the connections that have gone idle. A request in flight when the drain began answers with
 * keep-alive, so its connection only goes idle once it has ended, and nothing announces that.
 */
const IDLE_SWEEP_MS = 50;

/** What runs around the drain. */
export interface ShutdownSteps {
  /**
   * Stops starting new work (timers, queue pollers). Runs as soon as the signal arrives, while the drain runs, and gets
   * `drainSeconds` to finish.
   */
  before?: () => unknown;
  /**
   * Ends what never finishes on its own (SSE streams) cleanly. Runs at the drain deadline and gets `cutOffSeconds`,
   * then the connections are cut.
   */
  cutOff?: () => unknown;
  /** Closes what requests were using (MCP sessions, the pool). Runs once the server has drained. */
  after?: () => unknown;
  /**
   * Told what the shutdown is doing (`info`), that it ran out of time (`warn`), and why it failed (`error`).
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/**
 * Runs a step, giving up on it after a while.
 *
 * @param what - Its name, for the error.
 * @param run - The step. Nothing to do when it is left out.
 * @param seconds - How long it gets.
 * @returns Resolves when it finishes in time.
 * @throws What it threw, or that it did not finish in time.
 */
async function within(what: string, run: (() => unknown) | undefined, seconds: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const isLate = new Promise<never>((_settle, fail) => {
    timer = setTimeout(() => fail(new Error(`${what} did not finish in ${seconds} s`)), seconds * MS_PER_SECOND);
  });
  try {
    await Promise.race([Promise.resolve().then(run), isLate]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Stops accepting connections, and waits for every request to finish. A connection is closed as soon as it has no
 * request in flight, so a kept-alive one does not hold the drain to its deadline.
 *
 * @param server - The HTTP server.
 * @param drainSeconds - How long requests in flight get before their sockets are closed.
 * @param [cutOff] - Awaited at that deadline, before the sockets are closed.
 * @param [cutOffSeconds] - How long `cutOff` gets before the sockets are closed anyway.
 * @returns Resolves once the server has closed.
 * @throws What `cutOff` threw, or that it did not finish in time, once the server has closed anyway.
 */
export function drain(
  server: Server,
  drainSeconds: number,
  cutOff?: () => unknown,
  cutOffSeconds: number = HTTP_DEFAULTS.cutOffSeconds,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let failure: { error: unknown } | null = null;
    // A request that arrives on a kept-alive connection now is its last one.
    const closeAfter = (_request: IncomingMessage, response: ServerResponse): void => {
      response.shouldKeepAlive = false;
    };
    server.prependListener('request', closeAfter);
    const sweep = setInterval(() => server.closeIdleConnections(), IDLE_SWEEP_MS);
    // Subscriptions never finish on their own.
    const deadline = setTimeout(async () => {
      try {
        await within('cutOff', cutOff, cutOffSeconds);
      } catch (error) {
        failure = { error };
      } finally {
        server.closeAllConnections();
      }
    }, drainSeconds * MS_PER_SECOND);
    server.close(() => {
      clearTimeout(deadline);
      clearInterval(sweep);
      server.off('request', closeAfter);
      if (failure === null) {
        resolve();
        return;
      }
      reject(failure.error);
    });
    server.closeIdleConnections();
  });
}

/**
 * Runs one shutdown step, logging a failure instead of letting it skip the steps after it.
 *
 * @param step - Its name, in the line's `step` field.
 * @param run - The step. Nothing to do when it is left out.
 * @param log - Where a failure goes.
 * @returns true when it finished, false when it threw.
 */
async function attempt(step: string, run: (() => unknown) | undefined, log: Logger): Promise<boolean> {
  try {
    await run?.();
    return true;
  } catch (error) {
    log.error('[server] shutdown failed', { step, error: serializeError(error) });
    return false;
  }
}

/**
 * On SIGTERM or SIGINT: stops accepting, lets in-flight requests finish, closes, exits. A second signal exits at once.
 * `before` runs beside the drain. A step that throws, or outlasts its time, is logged and the rest still run, and the
 * process then exits 1.
 *
 * @param server - The listening server.
 * @param [steps] - Work to stop before the drain, streams to end at its deadline, resources to close after it, and
 *   where its lines go.
 * @param [overrides] - Settings that differ from `HTTP_DEFAULTS`.
 */
export function stopOnSignals(
  server: Server,
  { before, cutOff, after, log = consoleLogger }: ShutdownSteps = {},
  overrides: Partial<Pick<HttpSettings, 'drainSeconds' | 'cutOffSeconds' | 'shutdownDeadlineSeconds'>> = {},
): void {
  const { drainSeconds, cutOffSeconds, shutdownDeadlineSeconds } = withDefaults(HTTP_DEFAULTS, overrides);
  let isStopping = false;

  const stop = async (signal: NodeJS.Signals): Promise<void> => {
    if (isStopping) {
      process.exit(1);
    }
    isStopping = true;
    log.info(`[server] ${signal}: draining`, { signal });
    setTimeout(() => {
      log.warn('[server] shutdown took too long, exiting', { deadlineSeconds: shutdownDeadlineSeconds });
      process.exit(1);
    }, shutdownDeadlineSeconds * MS_PER_SECOND).unref();
    // Each step runs whatever the others did: the server stops accepting at once, even while before runs, and a
    // failed or stuck before or drain still closes.
    const results = await Promise.all([
      attempt('before', () => within('before', before, drainSeconds), log),
      attempt('drain', () => drain(server, drainSeconds, cutOff, cutOffSeconds), log),
    ]);
    results.push(await attempt('after', after, log));
    const isClean = results.every(Boolean);
    if (isClean) {
      log.info('[server] stopped');
      process.exit(0);
    }
    process.exit(1);
  };

  for (const signal of STOP_SIGNALS) {
    process.on(signal, (received) => void stop(received));
  }
}
