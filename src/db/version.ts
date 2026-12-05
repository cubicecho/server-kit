import { inArray, type SQL, sql } from 'drizzle-orm';
import { MIN_POSTGRES_MAJOR, TESTED_POSTGRES_MAJOR } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { DatabaseBootError } from './errors.ts';
import type { Queryable } from './wait.ts';

/** `server_version_num` is the major times this, plus the minor. */
const VERSION_NUM_PER_MAJOR = 10_000;

/** What the app needs of its Postgres. */
export interface PostgresNeeds {
  /** Extensions the migrations create, by name. */
  extensions?: readonly string[];
  /**
   * The newest major the app is tested on.
   *
   * @defaultValue `TESTED_POSTGRES_MAJOR`
   */
  testedMajor?: number;
}

/**
 * Runs a query and reads its rows, whichever driver the client is on.
 *
 * @param db - Drizzle client. postgres-js answers with the rows, pg and PGlite with an object holding them.
 * @param query - The query.
 * @returns The rows.
 */
async function rowsOf(db: Queryable, query: SQL): Promise<Record<string, unknown>[]> {
  const answer = await db.execute(query);
  const isWrapped = typeof answer === 'object' && answer !== null && 'rows' in answer;
  const rows = isWrapped ? answer.rows : answer;
  return Array.isArray(rows) ? rows : [];
}

/**
 * Refuses a Postgres the app cannot run on, before anything is migrated.
 *
 * @param db - Drizzle client.
 * @param [needs] - What the app needs besides the minimum version.
 * @param [log] - Warned when the server is newer than the app is tested on.
 * @returns Resolves once the server is known to be good enough.
 * @throws {@link DatabaseBootError} If its version can't be read, it is too old, or it lacks an extension.
 */
export async function requirePostgres(
  db: Queryable,
  { extensions = [], testedMajor = TESTED_POSTGRES_MAJOR }: PostgresNeeds = {},
  log: Logger = consoleLogger,
): Promise<void> {
  const [server] = await rowsOf(
    db,
    sql`select current_setting('server_version_num')::int as number, current_setting('server_version') as name`,
  );
  const major = Math.floor(Number(server?.number) / VERSION_NUM_PER_MAJOR);
  // An answer this can't read is refused: letting it through would skip the check it is here for.
  const isKnown = Number.isFinite(major);
  if (isKnown === false) {
    throw new DatabaseBootError(
      'Could not read the Postgres server version, so it cannot be checked. Nothing was changed. Check that DATABASE_URL points at Postgres.',
    );
  }
  if (major < MIN_POSTGRES_MAJOR) {
    throw new DatabaseBootError(
      `Postgres ${server?.name} is too old: ${MIN_POSTGRES_MAJOR} or later is needed. Nothing was changed.`,
    );
  }
  if (major > testedMajor) {
    log.warn(`[db] Postgres ${server?.name} is newer than ${testedMajor}, which this version is tested on`, {
      version: server?.name,
      testedMajor,
    });
  }
  await requireExtensions(db, extensions);
}

/**
 * Refuses a server that lacks an extension the migrations create.
 *
 * @param db - Drizzle client.
 * @param extensions - Extension names.
 * @throws {@link DatabaseBootError} Naming the ones the server does not have.
 */
async function requireExtensions(db: Queryable, extensions: readonly string[]): Promise<void> {
  if (extensions.length === 0) {
    return;
  }
  const isWanted = inArray(sql`name`, [...extensions]);
  const available = await rowsOf(db, sql`select name from pg_available_extensions where ${isWanted}`);
  const names = available.map((extension) => extension.name);
  const missing = extensions.filter((extension) => names.includes(extension) === false);
  if (missing.length > 0) {
    throw new DatabaseBootError(`Postgres has no ${missing.join(', ')} extension installed. Nothing was changed.`);
  }
}
