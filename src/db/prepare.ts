import { SqlState } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { appDatabase, createDatabase, type OpenAdmin, openAdmin } from './create.ts';
import type { DatabaseSettings } from './defaults.ts';
import { type ConnectionString, isSocket, readConnectionString, SCHEME_SEPARATOR } from './driver.ts';
import { DatabaseBootError, errorCode } from './errors.ts';
import { type PostgresNeeds, requirePostgres } from './version.ts';
import { type Queryable, startingReason, waitForDatabase } from './wait.ts';

/** Postgres's port, shown when the driver has none for a host. */
const DEFAULT_POSTGRES_PORT = 5432;
/** The name postgres-js gives a socket file in its directory, before the port. */
const SOCKET_FILE_PREFIX = '.s.PGSQL.';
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
    const reason = startingReason(error);
    if (reason === undefined) {
      throw error;
    }
    throw new DatabaseBootError(unreachable(url, reason), { cause: error });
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
      const database = appDatabase(url);
      log.info(`[db] created database "${database}"`, { database });
    }
    await waitForDatabase(db, settings, log);
  }
}

/**
 * Where the driver connects, for a message: each host with its port, or the socket file.
 *
 * @param url - The connection string.
 * @returns The places, or null when the driver cannot read the string, or a host may be part of the credentials.
 */
function serverOf(url: string): string | null {
  let connection: ConnectionString;
  try {
    connection = readConnectionString(url);
  } catch {
    return null;
  }
  const { host, port } = connection.options;
  // Everything up to the last `@` holds the userinfo, wherever the driver ended it: a password with an unencoded `/`
  // leaves part of itself as a host in postgres-js 4.
  const rest = url.slice(url.indexOf(SCHEME_SEPARATOR) + SCHEME_SEPARATOR.length);
  const userinfo = rest.slice(0, Math.max(rest.lastIndexOf('@'), 0));
  const mayHoldCredentials = host.some((name) => name === '' || userinfo.includes(name));
  if (mayHoldCredentials) {
    return null;
  }
  const places = host.map((name, index) => {
    const at = port[index] ?? DEFAULT_POSTGRES_PORT;
    if (isSocket(name)) {
      return `${name}/${SOCKET_FILE_PREFIX}${at}`;
    }
    return name.includes(':') ? `[${name}]:${at}` : `${name}:${at}`;
  });
  return places.join(', ');
}

/**
 * Says that a server cannot be reached, without its credentials.
 *
 * @param url - The connection string.
 * @param reason - Why, as the driver put it.
 * @returns The message. It names no place when the driver cannot read the string, rather than lose the error.
 */
function unreachable(url: string, reason: string): string {
  const where = serverOf(url);
  const at = where === null ? '' : ` at ${where}`;
  return (
    `Cannot reach Postgres${at} (${reason}). ` +
    'Check DATABASE_URL, and that the database is up and reachable from here. With a remote Docker daemon, a port ' +
    "published on 127.0.0.1 is on the daemon host's loopback."
  );
}
