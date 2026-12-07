import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import postgres from 'postgres';
import { SqlState } from '../consts.ts';
import { connectionOptions } from './connection.ts';
import { readConnectionString } from './driver.ts';
import { DatabaseBootError, errorCode } from './errors.ts';
import type { Queryable } from './wait.ts';

/** The database every server has, to connect to while the app's is missing. */
const MAINTENANCE_DATABASE = 'postgres';

const dialect = new PgDialect();

/** The least boot needs of a connection to the maintenance database. */
export interface AdminClient {
  unsafe: (query: string, parameters?: string[]) => PromiseLike<unknown>;
  end: () => Promise<void>;
}

/**
 * Opens a connection to the maintenance database.
 *
 * @param url - The app's connection string: its hosts, credentials and options.
 * @param database - The database to connect to in place of the one the string names.
 * @returns A client the caller must end.
 */
export type OpenAdmin = (url: string, database: string) => AdminClient;

/**
 * Opens one connection, with TLS decided as the app's own pool decides it.
 *
 * @param isProduction - Whether to force TLS to a host that is not private.
 * @returns A function that opens a client the caller must end.
 */
export function openAdmin(isProduction: boolean): OpenAdmin {
  // The `database` option beats the string's path in postgres-js, so the string is never rewritten: a rewrite through
  // `URL` refuses a host list or a socket the driver reads.
  return (url, database) => postgres(url, { max: 1, ...connectionOptions(url, isProduction), database });
}

/**
 * The database a connection string names, as the installed driver reads it.
 *
 * @param url - The connection string.
 * @returns The name the driver connects to: postgres-js 4 percent-decodes the path and 3.4 does not.
 * @throws {@link DatabaseBootError} If the driver cannot read it, or it names no database.
 */
export function appDatabase(url: string): string {
  const { options, path } = readConnectionString(url);
  // Without one postgres-js falls back to the environment, which is not read here.
  if (path === '') {
    throw new DatabaseBootError(
      'DATABASE_URL names no database, so there is nothing to create. Add its name as the path: postgres://user:password@host:5432/<database>.',
    );
  }
  // The path is not empty, so the driver's name is never null.
  return options.database ?? path;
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
  const database = appDatabase(url);
  const client = open(url, MAINTENANCE_DATABASE);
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
