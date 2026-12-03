import { GraphQLError } from 'graphql';

/** The status an operation refused before it runs is answered with. */
const BAD_REQUEST = 400;

/** The `extensions.code` values clients branch on. */
export const ErrorCode = {
  Unauthenticated: 'UNAUTHENTICATED',
  NotFound: 'NOT_FOUND',
  BadUserInput: 'BAD_USER_INPUT',
  TooManyRequests: 'TOO_MANY_REQUESTS',
  QueryTooComplex: 'QUERY_TOO_COMPLEX',
  Forbidden: 'FORBIDDEN',
  Conflict: 'CONFLICT',
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/**
 * Makes an error factory for one code.
 *
 * @param code - The `extensions.code` value.
 * @returns A function from message to error.
 */
const withCode =
  (code: ErrorCode) =>
  (message: string): GraphQLError =>
    new GraphQLError(message, { extensions: { code } });

/** Arguments the caller can fix. */
export const badInput = withCode(ErrorCode.BadUserInput);
/** Missing, or someone else's. Deliberately one code. */
export const notFound = withCode(ErrorCode.NotFound);
/** This kind of caller may never do this. Never for a row: that is NOT_FOUND, so its existence is not confirmed. */
export const forbidden = withCode(ErrorCode.Forbidden);
/** The request is fine, but the instance is in a state that refuses it. */
export const conflict = withCode(ErrorCode.Conflict);

/**
 * Builds the signed-out refusal. Clients drop their session on it.
 *
 * @param [message] - Client-readable message.
 * @returns The error, for the caller to throw.
 */
export function unauthenticated(message = 'Not authenticated'): GraphQLError {
  return new GraphQLError(message, { extensions: { code: ErrorCode.Unauthenticated } });
}

/**
 * Builds the rate-limit refusal.
 *
 * @param message - Client-readable message.
 * @param retryAfter - Seconds until the caller may try again.
 * @returns The error, for the caller to throw.
 */
export function rateLimited(message: string, retryAfter: number): GraphQLError {
  return new GraphQLError(message, { extensions: { code: ErrorCode.TooManyRequests, retryAfter } });
}

/**
 * Builds the refusal of an operation that asks for more than one may.
 *
 * @param message - Which limit it went over.
 * @returns The error, answered as a 400.
 */
export function tooComplex(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: ErrorCode.QueryTooComplex, http: { status: BAD_REQUEST } },
  });
}

/**
 * Reads the signed-in user's id.
 *
 * @param context - Request context.
 * @returns The user's id.
 * @throws UNAUTHENTICATED when nobody is signed in: the id is missing, null or empty.
 */
export function requireAuth(context: { userId?: string | null }): string {
  const { userId } = context;
  const isSignedOut = userId === undefined || userId === null || userId === '';
  if (isSignedOut) {
    throw unauthenticated();
  }
  return userId;
}

/**
 * Reads what one error says about itself, without its causes.
 *
 * @param error - Anything that was thrown, or a cause.
 * @returns Its message. An AggregateError with none speaks for its errors, and an Error with none gives its code or name.
 */
function ownMessage(error: unknown): string {
  if (error instanceof AggregateError && error.message === '') {
    const inner: unknown[] = error.errors;
    return [...new Set(inner.map(ownMessage))].join(', ');
  }
  if (error instanceof Error) {
    const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
    return error.message || code || error.name;
  }
  return String(error);
}

/**
 * Reads the message of any caught value, with the chain of causes behind it.
 *
 * @remarks
 * Drizzle wraps a failed connect as "Failed query: select 1", with the driver's ECONNREFUSED on `cause`, so the outer
 * message alone hides why. Only messages are read: never a driver's `detail`, nor a query error's `query` or `params`.
 *
 * @param error - Whatever was thrown.
 * @returns Each message in the `cause` chain, outermost first, joined with ": ", each said once. A value with none is
 * given as text.
 */
export function errorMessage(error: unknown): string {
  const messages: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current !== undefined && current !== null && seen.has(current) === false) {
    seen.add(current);
    const message = ownMessage(current);
    const isNew = message !== '' && messages.includes(message) === false;
    if (isNew) {
      messages.push(message);
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return messages.length === 0 ? String(error) : messages.join(': ');
}
