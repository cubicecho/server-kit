/** Thrown when boot cannot use the database. Its message is written for whoever runs the server. */
export class DatabaseBootError extends Error {
  override name = 'DatabaseBootError';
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
