import { GraphQLError } from 'graphql';
import { Logger } from 'graphql-yoga';

const TAG = '[graphql]';
/** A line of a stack that names a place in the code. */
const FRAME = /^\s+at /;

/** What Yoga logs a line with. */
interface LineAttributes {
  /** The error, when there is one. */
  err?: unknown;
  /** Which request the line belongs to. The response carries it as `x-request-id`. */
  requestId?: unknown;
}

/** A query drizzle could not run. Its message and its `params` hold the values, which can be secrets. */
interface QueryError extends Error {
  query: string;
  params: unknown[];
}

/**
 * Carries an error past the logger, which prints what `toJSON` returns. `GraphQLError` has a `toJSON` of its own that
 * drops the cause, so the error would arrive without it.
 */
class Carrier {
  private readonly error: unknown;

  /**
   * Wraps an error.
   *
   * @param error - What the writer is to get.
   */
  constructor(error: unknown) {
    this.error = error;
  }

  /**
   * Hands the error over.
   *
   * @returns The error itself.
   */
  toJSON(): unknown {
    return this.error;
  }
}

/**
 * Makes a logger, and every child Yoga makes of it, pass errors on whole.
 *
 * @param logger - The logger, changed in place.
 * @returns The same logger.
 */
function keepErrors(logger: Logger): Logger {
  const { error, child } = logger;
  logger.error = (...args: unknown[]) => {
    const [first, ...rest] = args;
    const carried = isLineAttributes(first) ? { ...first, err: new Carrier(first.err) } : first;
    Reflect.apply(error, logger, [carried, ...rest]);
  };
  logger.child = (...args: unknown[]) => keepErrors(Reflect.apply(child, logger, args));
  return logger;
}

/**
 * Says whether a logged value is attributes with an error in them.
 *
 * @param value - What was logged.
 * @returns Whether it has `err`.
 */
function isLineAttributes(value: unknown): value is LineAttributes {
  return typeof value === 'object' && value !== null && 'err' in value;
}

/**
 * Says whether an error is a query's. It goes by the shape, so that this entry does not import drizzle.
 *
 * @param error - Any error.
 * @returns Whether it carries a query and its parameters.
 */
function isQueryError(error: Error): error is QueryError {
  return 'query' in error && 'params' in error && Array.isArray(error.params);
}

/**
 * Lists an error and what caused it.
 *
 * @param error - The outermost error.
 * @returns Them, outermost first.
 */
function causes(error: Error): Error[] {
  const chain: Error[] = [];
  let next: unknown = error;
  while (next instanceof Error && chain.includes(next) === false) {
    chain.push(next);
    next = next.cause;
  }
  return chain;
}

/**
 * Describes one error of a chain with a query in it, without any value the query carried. A driver's `detail` is one
 * too ("Key (email)=(…) already exists"), so only its message and code are read.
 *
 * @param error - The error.
 * @returns Its message and code, then where it was thrown.
 */
function withoutValues(error: Error): string {
  const message = isQueryError(error) ? `Failed query: ${error.query}` : error.message;
  const code = 'code' in error && typeof error.code === 'string' ? ` (${error.code})` : '';
  const { stack = '' } = error;
  // After the message: a value in it can have a line that looks like a frame.
  const start = stack.lastIndexOf(error.message);
  const isRewritten = start === -1;
  const frames = isRewritten
    ? []
    : stack
        .slice(start + error.message.length)
        .split('\n')
        .filter((line) => FRAME.test(line));
  return [`${error.name}: ${message}${code}`, ...frames].join('\n');
}

/**
 * Picks what to print for an error.
 *
 * @param error - The error.
 * @returns The error itself, or a description of it when printing it would print a query's parameters.
 */
function printable(error: unknown): unknown {
  if (error instanceof Error && causes(error).some(isQueryError)) {
    return causes(error).map(withoutValues).join('\nCaused by: ');
  }
  return error;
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
  return isMasked ? [error.path?.join('.') ?? '', printable(error.originalError)] : [printable(error)];
}

/**
 * Yoga's logger with the `[graphql]` tag: warnings and errors, each with its request's id.
 *
 * @remarks
 * The level is fixed, so `LOG_LEVEL` and `DEBUG` in the environment cannot turn on lines that describe requests.
 * An attribute that is not named here is never printed, since operation variables carry sign-in tokens, and a failed
 * query is printed without its parameters.
 */
export const graphqlLogger = keepErrors(
  new Logger({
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
  }),
);

/** Yoga's `requestId` option: each request gets an id of ours, never one the caller chose. */
export const REQUEST_ID = Object.freeze({ trustHeader: false });
