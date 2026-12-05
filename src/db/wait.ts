import { setTimeout as sleep } from 'node:timers/promises';
import { type SQL, sql } from 'drizzle-orm';
import { SqlState } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { withDefaults } from '../settings.ts';
import { DATABASE_DEFAULTS, type DatabaseSettings } from './defaults.ts';
import { errorCode } from './errors.ts';

/** Codes that mean "not up yet", from the network or from Postgres starting. Anything else is a real failure. */
const RETRYABLE_CODES: readonly string[] = [
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  SqlState.CannotConnectNow,
];

/** Anything that can run a query: the Drizzle client on postgres-js, pg or PGlite. */
export interface Queryable {
  execute: (query: SQL) => PromiseLike<unknown>;
}

/**
 * Whether a failure is a database that is still starting.
 *
 * @param error - Whatever was thrown.
 * @returns true when waiting may cure it.
 */
export function isStillStarting(error: unknown): boolean {
  const code = errorCode(error);
  return code !== undefined && RETRYABLE_CODES.includes(code);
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
      const shouldGiveUp = isStillStarting(error) === false || isOutOfTime;
      if (shouldGiveUp) {
        throw error;
      }
      const code = errorCode(error);
      log.warn(`[db] Postgres is not answering yet (${code}), retrying in ${delay} ms`, { code, delayMs: delay });
      await sleep(delay);
    }
  }
}
