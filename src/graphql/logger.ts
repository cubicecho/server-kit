import { GraphQLError } from 'graphql';
import { Logger } from 'graphql-yoga';

const TAG = '[graphql]';

/** What Yoga logs a line with. */
interface LineAttributes {
  /** The error, when there is one. */
  err?: unknown;
  /** Which request the line belongs to. The response carries it as `x-request-id`. */
  requestId?: unknown;
}

/**
 * Picks what to print for a logged error. A masked one prints its path and its cause, which carries the real stack.
 *
 * @param error - What was logged.
 * @returns The values to print.
 */
function describe(error: unknown): unknown[] {
  if (error === undefined) {
    return [];
  }
  const isMasked = error instanceof GraphQLError && error.originalError !== undefined;
  return isMasked ? [error.path?.join('.') ?? '', error.originalError] : [error];
}

/**
 * Yoga's logger with the `[graphql]` tag: warnings and errors, each with its request's id.
 *
 * @remarks
 * The level is fixed, so `LOG_LEVEL` and `DEBUG` in the environment cannot turn on lines that describe requests.
 * An attribute that is not named here is never printed, since operation variables carry sign-in tokens.
 */
export const graphqlLogger = new Logger({
  level: 'warn',
  writers: [
    {
      write: (level, attributes, message) => {
        const { err, requestId }: LineAttributes = Array.isArray(attributes) ? {} : (attributes ?? {});
        const parts = [TAG, requestId, message].filter((part) => part !== undefined && part !== null && part !== '');
        const print = level === 'error' ? console.error : console.warn;
        print(...parts, ...describe(err));
      },
    },
  ],
});

/** Yoga's `requestId` option: each request gets an id of ours, never one the caller chose. */
export const REQUEST_ID = Object.freeze({ trustHeader: false });
