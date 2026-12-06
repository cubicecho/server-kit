import { SqlState } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { createDatabase, maintenanceTarget, type OpenAdmin, openAdmin } from './create.ts';
import type { DatabaseSettings } from './defaults.ts';
import { DatabaseBootError, errorCode, parseDatabaseUrl } from './errors.ts';
import { type PostgresNeeds, requirePostgres } from './version.ts';
import { isStillStarting, type Queryable, waitForDatabase } from './wait.ts';

/** Postgres's port, shown when a connection string names none. */
const DEFAULT_POSTGRES_PORT = '5432';
/** Drops every line: the server is checked again, and warned about, once the database is there. */
const QUIET: Logger = { info: () => {}, warn: () => {}, error: () => {} };

/** How a database is made ready. */
export interface PrepareOptions extends PostgresNeeds, Partial<DatabaseSettings> {
  /** The connection string the client was built from. */
  url: string;
  /** Whether to force TLS to a host that is not private. */
  isProduction: boolean;
  /**
   * Where retries and warnings (`warn`) and the creation (`info`) are reported.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
  /**
   * Opens the maintenance connection. Tests replace it.
   *
   * @defaultValue a postgres-js client
   */
  open?: OpenAdmin;
}

/**
 * Makes the database ready to migrate: waits for it, creates it when it is missing, and checks its version.
 *
 * @param db - The app's Drizzle client.
 * @param options - Where the database is, and what the app needs of it.
 * @returns Resolves once the app may migrate.
 * @throws {@link DatabaseBootError} If the app cannot run on it. The message says why, and what to do.
 */
export async function prepareDatabase(db: Queryable, options: PrepareOptions): Promise<void> {
  const { url, isProduction, log = consoleLogger, open = openAdmin(isProduction), extensions, testedMajor } = options;
  const { connectTimeoutMs, firstRetryDelayMs, maxRetryDelayMs, retryBackoffFactor } = options;
  const settings = { connectTimeoutMs, firstRetryDelayMs, maxRetryDelayMs, retryBackoffFactor };
  const needs = { extensions, testedMajor };
  try {
    await waitOrCreate(db, { url, settings, needs, log, open });
  } catch (error) {
    if (isStillStarting(error)) {
      throw new DatabaseBootError(unreachable(url, errorCode(error)), { cause: error });
    }
    throw error;
  }
  await requirePostgres(db, needs, log);
}

/** What `waitOrCreate` works with. */
interface WaitOptions {
  url: string;
  settings: Partial<DatabaseSettings>;
  needs: PostgresNeeds;
  log: Logger;
  open: OpenAdmin;
}

/**
 * Waits for the database, creating it first when the server is up without it.
 *
 * @param db - The app's Drizzle client.
 * @param options - Where the database is, and how long to wait.
 */
async function waitOrCreate(db: Queryable, { url, settings, needs, log, open }: WaitOptions): Promise<void> {
  try {
    await waitForDatabase(db, settings, log);
  } catch (error) {
    if (errorCode(error) !== SqlState.InvalidCatalogName) {
      throw error;
    }
    const created = await createDatabase(url, open, (server) => requirePostgres(server, needs, QUIET));
    if (created) {
      const { database } = maintenanceTarget(url);
      log.info(`[db] created database "${database}"`, { database });
    }
    await waitForDatabase(db, settings, log);
  }
}

/**
 * Says that a server cannot be reached, without its credentials.
 *
 * @param url - The connection string.
 * @param code - Why, as the driver put it.
 * @returns The message.
 * @throws {@link DatabaseBootError} If the connection string is not a URL.
 */
function unreachable(url: string, code: string | undefined): string {
  const { hostname, port } = parseDatabaseUrl(url);
  return (
    `Cannot reach Postgres at ${hostname}:${port || DEFAULT_POSTGRES_PORT} (${code}). ` +
    'Check DATABASE_URL, and that the database is up and reachable from here. With a remote Docker daemon, a port ' +
    "published on 127.0.0.1 is on the daemon host's loopback."
  );
}
