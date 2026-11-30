import type { Server } from 'node:http';
import { HTTP_DEFAULTS, type HttpSettings } from './defaults.ts';

const MS_PER_SECOND = 1000;
/** What an orchestrator, or Ctrl-C, sends to ask for a stop. */
const STOP_SIGNALS: readonly NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

/** What runs around the drain. */
export interface ShutdownSteps {
  /** Stops starting new work (timers, queue pollers). Runs as soon as the signal arrives. */
  before?: () => unknown;
  /** Closes what requests were using (MCP sessions, the pool). Runs once the server has drained. */
  after?: () => unknown;
}

/**
 * Stops accepting connections, and waits for every request to finish.
 *
 * @param server - The HTTP server.
 * @param drainSeconds - How long requests in flight get before their sockets are closed.
 * @returns Resolves once the server has closed.
 */
export function drain(server: Server, drainSeconds: number): Promise<void> {
  return new Promise((resolve) => {
    // Subscriptions never finish on their own.
    const cutOff = setTimeout(() => server.closeAllConnections(), drainSeconds * MS_PER_SECOND);
    server.close(() => {
      clearTimeout(cutOff);
      resolve();
    });
    server.closeIdleConnections();
  });
}

/**
 * On SIGTERM or SIGINT: stops accepting, lets in-flight requests finish, closes, exits. A second signal exits at once.
 *
 * @param server - The listening server.
 * @param [steps] - Work to stop before the drain, and resources to close after it.
 * @param [overrides] - Settings that differ from `HTTP_DEFAULTS`.
 */
export function stopOnSignals(
  server: Server,
  { before, after }: ShutdownSteps = {},
  overrides: Partial<Pick<HttpSettings, 'drainSeconds' | 'shutdownDeadlineSeconds'>> = {},
): void {
  const { drainSeconds, shutdownDeadlineSeconds } = { ...HTTP_DEFAULTS, ...overrides };
  let isStopping = false;

  const stop = async (signal: NodeJS.Signals): Promise<void> => {
    if (isStopping) {
      process.exit(1);
    }
    isStopping = true;
    console.log(`[server] ${signal}: draining`);
    setTimeout(() => {
      console.error('[server] shutdown took too long, exiting');
      process.exit(1);
    }, shutdownDeadlineSeconds * MS_PER_SECOND).unref();
    try {
      await before?.();
      await drain(server, drainSeconds);
      await after?.();
    } catch (error) {
      console.error('[server] shutdown failed:', error);
      process.exit(1);
    }
    console.log('[server] stopped');
    process.exit(0);
  };

  for (const signal of STOP_SIGNALS) {
    process.on(signal, (received) => void stop(received));
  }
}
