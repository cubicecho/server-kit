import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import postgres from 'postgres';
import { SqlState } from '../consts.ts';
import { connectionOptions } from './connection.ts';
import { DatabaseBootError, errorCode, parseDatabaseUrl } from './errors.ts';
import type { Queryable } from './wait.ts';

/** The database every server has, to connect to while the app's is missing. */
const MAINTENANCE_DATABASE = 'postgres';

const dialect = new PgDialect();

/** The least boot needs of a connection to the maintenance database. */
export interface AdminClient {
  unsafe: (query: string, parameters?: string[]) => PromiseLike<unknown>;
  end: () => Promise<void>;
}

/** Opens a connection to the maintenance database. */
export type OpenAdmin = (url: string) => AdminClient;

/** A connection string's database, and where to create it from. */
export interface MaintenanceTarget {
  /** The database the connection string names. */
  database: string;
  /** The same server and credentials, on the maintenance database. */
  maintenanceUrl: string;
}

/**
 * Opens one connection, with TLS decided as the app's own pool decides it.
 *
 * @param isProduction - Whether to force TLS to a host that is not private.
 * @returns A function that opens a client the caller must end.
 */
export function openAdmin(isProduction: boolean): OpenAdmin {
  return (url) => postgres(url, { max: 1, ...connectionOptions(url, isProduction) });
}

/**
 * Splits a connection string into its database and the server's maintenance database.
 *
 * @param url - The connection string.
 * @returns Both.
 * @throws {@link DatabaseBootError} If it is not a URL, or names no database.
 */
export function maintenanceTarget(url: string): MaintenanceTarget {
  const parsed = parseDatabaseUrl(url);
  // Without one postgres-js falls back to the environment, which is not read here.
  if (parsed.pathname.slice(1) === '') {
    throw new DatabaseBootError(
      'DATABASE_URL names no database, so there is nothing to create. Add its name as the path: postgres://user:password@host:5432/<database>.',
    );
  }
  // The name the installed driver connects to: postgres-js 4 percent-decodes the path and 3.4 does not. Building a
  // client parses the options and opens nothing. The path is not empty, so the driver's name is never null.
  const database = postgres(url, { max: 1 }).options.database ?? parsed.pathname.slice(1);
  parsed.pathname = `/${MAINTENANCE_DATABASE}`;
  return { database, maintenanceUrl: parsed.toString() };
}

/**
 * Quotes a name as a SQL identifier.
 *
 * @param name - The raw identifier.
 * @returns The identifier, safe in a statement.
 */
function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

/**
 * Lets a maintenance connection run Drizzle's queries.
 *
 * @param client - The connection.
 * @returns It, as something `requirePostgres` can ask.
 */
function queryable(client: AdminClient): Queryable {
  return {
    execute: (query: SQL) => {
      const { sql, params } = dialect.sqlToQuery(query);
      return client.unsafe(sql, params.map(String));
    },
  };
}

/**
 * Creates the database a connection string names.
 *
 * @param url - The connection string whose database is missing.
 * @param open - Opens the maintenance connection.
 * @param check - Throws when the app cannot run on the server. Called before anything is created.
 * @returns true when this call created it, false when another instance got there first.
 * @throws {@link DatabaseBootError} If the role may not create databases.
 */
export async function createDatabase(
  url: string,
  open: OpenAdmin,
  check: (server: Queryable) => Promise<void>,
): Promise<boolean> {
  const { database, maintenanceUrl } = maintenanceTarget(url);
  const client = open(maintenanceUrl);
  try {
    await check(queryable(client));
    await client.unsafe(`create database ${quoteIdentifier(database)}`);
    return true;
  } catch (error) {
    const code = errorCode(error);
    if (code === SqlState.DuplicateDatabase) {
      return false;
    }
    if (code === SqlState.InsufficientPrivilege) {
      throw new DatabaseBootError(
        `Database "${database}" does not exist, and this role may not create it. Create it, or grant the role CREATEDB.`,
        { cause: error },
      );
    }
    throw error;
  } finally {
    await client.end();
  }
}
