import { sql } from 'drizzle-orm';
import type { Queryable } from '../db/wait.ts';

/** What `/healthz` answers. */
export interface Health {
  /** Whether Postgres answered a query just now. */
  ok: boolean;
  /** The release this instance is running. */
  version: string;
}

/**
 * Round-trips to Postgres. A live process with a dead database is not healthy.
 *
 * @param db - Drizzle client.
 * @param version - The release this instance is running.
 * @param [log] - Told why it is not ok.
 * @returns The report. It never says why, since anyone may ask and a driver's error names hosts and users.
 */
export async function checkHealth(
  db: Queryable,
  version: string,
  log: (message: string, error: unknown) => void = console.error,
): Promise<Health> {
  try {
    await db.execute(sql`select 1`);
    return { ok: true, version };
  } catch (error) {
    log('[health] Postgres did not answer:', error);
    return { ok: false, version };
  }
}
