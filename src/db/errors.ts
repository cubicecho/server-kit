/** Thrown when boot cannot use the database. Its message is written for whoever runs the server. */
export class DatabaseBootError extends Error {
  override name = 'DatabaseBootError';
}

/**
 * Parses a connection string, refusing one that is not a URL without repeating it: it holds the password.
 *
 * @param url - The connection string.
 * @returns The parsed URL.
 * @throws {@link DatabaseBootError} If it does not parse. Node's own error would carry the whole string.
 */
export function parseDatabaseUrl(url: string): URL {
  if (URL.canParse(url) === false) {
    throw new DatabaseBootError(
      'DATABASE_URL is not a valid URL. Percent-encode any character in the user or password that is not a letter, a digit or one of - . _ ~',
    );
  }
  return new URL(url);
}

/**
 * Reads the driver or errno code of an error, or of whatever caused it.
 *
 * @param error - Whatever was thrown. Drizzle wraps the driver's error.
 * @returns The code, or undefined when there is none.
 */
export function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return 'cause' in error ? errorCode(error.cause) : undefined;
}
