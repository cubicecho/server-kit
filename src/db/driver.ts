import postgres from 'postgres';
import { DatabaseBootError } from './errors.ts';

/** What sits between a connection string's scheme and the rest. */
export const SCHEME_SEPARATOR = '://';

/** The options postgres-js resolved from a connection string that the kit reads. 3.4 and 4 agree on these. */
export interface DriverOptions {
  /** Every host it tries, in order: a name, an IP literal without brackets, or a unix socket's directory. */
  host: readonly string[];
  /** The port for each host. */
  port: readonly number[];
  /** The database it connects to. */
  database: string | null | undefined;
  /** The TLS it settled on, from the query, the environment or its default. */
  ssl: unknown;
}

/** A connection string, as the installed postgres-js reads it. */
export interface ConnectionString {
  /** What the driver connects with. */
  options: DriverOptions;
  /** The path without its slash: the database the string names, or empty when it names none. */
  path: string;
  /** The query, as the driver reads it: the part after the hosts, never anything in the userinfo. */
  query: URLSearchParams;
}

/**
 * Whether a host the driver connects to is a unix socket: postgres-js reads a host with a slash as its directory.
 *
 * @param host - One of the driver's hosts.
 * @returns true for a socket directory.
 */
export function isSocket(host: string): boolean {
  return host.includes('/');
}

/**
 * Reads a connection string as the driver that will connect with it does, refusing one it cannot read without
 * repeating it: it holds the password.
 *
 * @param url - The connection string.
 * @returns What the driver connects to, and the path and query it read them from.
 * @throws {@link DatabaseBootError} If the driver cannot read it. Its own error may carry the whole string.
 */
export function readConnectionString(url: string): ConnectionString {
  try {
    // Building a client parses the options and opens nothing. It also takes what the URL leaves out from the PG*
    // environment variables, as the app's own pool will.
    const { options } = postgres(url, { max: 1 });
    // The query and path start after the hosts, as postgres-js 4 cuts them: a `?` or `/` in an encoded password
    // stays in the userinfo. 3.4 hands the whole string to `URL`, which agrees on every string both can read.
    const rest = url.slice(url.indexOf(SCHEME_SEPARATOR) + SCHEME_SEPARATOR.length);
    const hostsEnd = rest.search(/[/?]/);
    const tail = new URL(`postgres://x${hostsEnd === -1 ? '' : rest.slice(hostsEnd)}`);
    return { options, path: tail.pathname.slice(1), query: tail.searchParams };
  } catch {
    throw new DatabaseBootError(
      'DATABASE_URL is not a connection string postgres-js can read. Percent-encode any character in the user or password that is not a letter, a digit or one of - . _ ~',
    );
  }
}
