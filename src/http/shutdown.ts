import type { Server } from 'node:http';
import { MS_PER_SECOND } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import { withDefaults } from '../settings.ts';
import { HTTP_DEFAULTS, type HttpSettings } from './defaults.ts';

/** What an orchestrator, or Ctrl-C, sends to ask for a stop. */
const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

/** What runs around the drain. */
export interface ShutdownSteps {
  /** Stops starting new work (timers, queue pollers). Runs as soon as the signal arrives. */
  before?: () => unknown;
  /** Ends what never finishes on its own (SSE streams) cleanly. Runs at the drain deadline, before connections are cut. */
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
 * Stops accepting connections, and waits for every request to finish.
 *
 * @param server - The HTTP server.
 * @param drainSeconds - How long requests in flight get before their sockets are closed.
 * @param [cutOff] - Awaited at that deadline, before the sockets are closed.
 * @returns Resolves once the server has closed.
 * @throws What `cutOff` threw, once the server has closed anyway.
 */
export function drain(server: Server, drainSeconds: number, cutOff?: () => unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    let failure: { error: unknown } | null = null;
    // Subscriptions never finish on their own.
    const deadline = setTimeout(async () => {
      try {
        await cutOff?.();
      } catch (error) {
        failure = { error };
      }
      server.closeAllConnections();
    }, drainSeconds * MS_PER_SECOND);
    server.close(() => {
      clearTimeout(deadline);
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
 * On SIGTERM or SIGINT: stops accepting, lets in-flight requests finish, closes, exits. A second signal exits at once.
 *
 * @param server - The listening server.
 * @param [steps] - Work to stop before the drain, streams to end at its deadline, resources to close after it, and
 *   where its lines go.
 * @param [overrides] - Settings that differ from `HTTP_DEFAULTS`.
 */
export function stopOnSignals(
  server: Server,
  { before, cutOff, after, log = consoleLogger }: ShutdownSteps = {},
  overrides: Partial<Pick<HttpSettings, 'drainSeconds' | 'shutdownDeadlineSeconds'>> = {},
): void {
  const { drainSeconds, shutdownDeadlineSeconds } = withDefaults(HTTP_DEFAULTS, overrides);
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
    try {
      await before?.();
      await drain(server, drainSeconds, cutOff);
      await after?.();
    } catch (error) {
      log.error('[server] shutdown failed', { error: serializeError(error) });
      process.exit(1);
    }
    log.info('[server] stopped');
    process.exit(0);
  };

  for (const signal of STOP_SIGNALS) {
    process.on(signal, (received) => void stop(received));
  }
}
