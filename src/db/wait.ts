import { setTimeout as sleep } from 'node:timers/promises';
import { type SQL, sql } from 'drizzle-orm';
import { SqlState } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { withDefaults } from '../settings.ts';
import { DATABASE_DEFAULTS, type DatabaseSettings } from './defaults.ts';
import { errorCode } from './errors.ts';

/** Codes that mean "not up yet", from the network, the driver or Postgres starting. */
const RETRYABLE_CODES: readonly string[] = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'CONNECTION_CLOSED',
  SqlState.CannotConnectNow,
];
/** What node-postgres says when the server hangs up. It gives this failure no code. */
const PG_HANG_UP_MESSAGE = 'Connection terminated unexpectedly';

/** Anything that can run a query: the Drizzle client on postgres-js, pg or PGlite. */
export interface Queryable {
  execute: (query: SQL) => PromiseLike<unknown>;
}

/**
 * Whether node-postgres reported that the server hung up.
 *
 * @param error - Whatever was thrown. Drizzle wraps the driver's error.
 * @returns true when the error, or whatever caused it, says so.
 */
function isPgHangUp(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.message === PG_HANG_UP_MESSAGE || isPgHangUp(error.cause);
}

/**
 * Reads why a database that is still starting did not answer.
 *
 * @param error - Whatever was thrown.
 * @returns The driver's code, or its message for a hang-up with no code. Undefined when waiting will not cure it.
 */
export function startingReason(error: unknown): string | undefined {
  const code = errorCode(error);
  const isRetryable = code !== undefined && RETRYABLE_CODES.includes(code);
  if (isRetryable) {
    return code;
  }
  return isPgHangUp(error) ? PG_HANG_UP_MESSAGE : undefined;
}

/**
 * Waits until Postgres answers a query.
 *
 * @param db - Drizzle client.
 * @param [overrides] - Settings that differ from `DATABASE_DEFAULTS`.
 * @param [log] - Warned before each retry.
 * @returns Resolves once connected.
 * @throws A failure that waiting will not cure at once, or the last one when the time is up.
 */
export async function waitForDatabase(
  db: Queryable,
  overrides: Partial<DatabaseSettings> = {},
  log: Logger = consoleLogger,
): Promise<void> {
  const settings = withDefaults(DATABASE_DEFAULTS, overrides);
  const deadline = Date.now() + settings.connectTimeoutMs;
  const nextDelay = (delay: number): number => Math.min(delay * settings.retryBackoffFactor, settings.maxRetryDelayMs);
  for (let delay = settings.firstRetryDelayMs; ; delay = nextDelay(delay)) {
    try {
      await db.execute(sql`select 1`);
      return;
    } catch (error) {
      const isOutOfTime = Date.now() + delay > deadline;
      const reason = startingReason(error);
      const shouldGiveUp = reason === undefined || isOutOfTime;
      if (shouldGiveUp) {
        throw error;
      }
      const code = errorCode(error);
      const fields = { reason, ...(code === undefined ? {} : { code }), delayMs: delay };
      log.warn(`[db] Postgres is not answering yet (${reason}), retrying in ${delay} ms`, fields);
      await sleep(delay);
    }
  }
}
