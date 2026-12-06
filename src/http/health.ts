import { sql } from 'drizzle-orm';
import type { AuthMode } from '../auth-mode/mode.ts';
import type { Queryable } from '../db/wait.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';

/** What `/healthz` answers. */
export interface Health {
  /** Whether Postgres answered a query just now. */
  ok: boolean;
  /** The release this instance is running. */
  version: string;
  /** The auth mode the server runs in, when the app passes it. */
  authMode?: AuthMode;
}

/**
 * Round-trips to Postgres. A live process with a dead database is not healthy.
 *
 * @param db - Drizzle client.
 * @param version - The release this instance is running.
 * @param [log] - Told why it is not ok, as an `error` with the driver's error in `error`.
 * @param [authMode] - The server's auth mode, reported as it is. Left out of the answer without it.
 * @returns The report. It never says why, since anyone may ask and a driver's error names hosts and users.
 */
export async function checkHealth(
  db: Queryable,
  version: string,
  log: Logger = consoleLogger,
  authMode?: AuthMode,
): Promise<Health> {
  const mode = authMode === undefined ? {} : { authMode };
  try {
    await db.execute(sql`select 1`);
    return { ok: true, version, ...mode };
  } catch (error) {
    log.error('[health] Postgres did not answer', { error: serializeError(error) });
    return { ok: false, version, ...mode };
  }
}
