import { GraphQLError } from 'graphql';
import { Logger as YogaLogger } from 'graphql-yoga';
import { consoleLogger, type LogFields, type Logger } from '../log/logger.ts';

const TAG = '[graphql]';
/** A line of a stack that names a place in the code. */
const FRAME = /^\s+at /;
/** Where drizzle keeps a class's name, which survives minifying, as `instanceof` across two copies of drizzle does not. */
const ENTITY_KIND = Symbol.for('drizzle:entityKind');
const QUERY_ERROR_KIND = 'DrizzleQueryError';

/** What Yoga logs a line with. */
interface LineAttributes {
  /** The error, when there is one. */
  err?: unknown;
  /** Which request the line belongs to. The response carries it as `x-request-id`. */
  requestId?: unknown;
}

/**
 * A query drizzle could not run. Its `params`, and its message when `paramsInErrors` is on, hold the values, which can
 * be secrets. Its cause is the driver's error, whose `detail` can hold the whole row.
 */
interface QueryError extends Error {
  query: string;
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
function keepErrors(logger: YogaLogger): YogaLogger {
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
 * Says whether an error is drizzle's failed query. It goes by drizzle's entity kind, so that this entry does not import
 * drizzle: not by `params`, which drizzle leaves undefined unless `paramsInErrors` is set, and which a driver's own
 * error can carry too (PGlite's does).
 *
 * @param error - Any error.
 * @returns Whether drizzle threw it for a failed query.
 */
function isQueryError(error: Error): error is QueryError {
  const kind: unknown = Reflect.get(error.constructor, ENTITY_KIND);
  return kind === QUERY_ERROR_KIND && 'query' in error && typeof error.query === 'string';
}

/**
 * Says whether an error is Postgres's, as a driver reports it with no drizzle around it: postgres-js, pg and PGlite all
 * give it a `severity` and a SQLSTATE `code`. Its `detail` can hold the whole row, and postgres-js and PGlite add the
 * query's parameters to it too.
 *
 * @param error - Any error.
 * @returns Whether a driver threw it for Postgres.
 */
function isDriverError(error: Error): boolean {
  return 'severity' in error && typeof error.severity === 'string' && 'code' in error && typeof error.code === 'string';
}

/**
 * Lists an error and what caused it. A GraphQLError's cause is its `originalError`: drizzle-graphql hands a failed
 * query on inside one.
 *
 * @param error - The outermost error.
 * @returns Them, outermost first.
 */
function causes(error: Error): Error[] {
  const chain: Error[] = [];
  let next: unknown = error;
  while (next instanceof Error && chain.includes(next) === false) {
    chain.push(next);
    next = next.cause ?? (next instanceof GraphQLError ? next.originalError : undefined);
  }
  return chain;
}

/**
 * Describes one error of a chain with a query or a driver's error in it, without any value the query carried. A driver's `detail` is one
 * too ("Key (email)=(…) already exists"), so only its message and code are read, and a wrapper that repeats a query
 * error's message has it replaced by the query alone.
 *
 * @param error - The error.
 * @param queries - The chain's failed queries.
 * @returns Its message and code, then where it was thrown.
 */
function withoutValues(error: Error, queries: QueryError[]): string {
  const message = queries.reduce(
    (text, query) => text.replaceAll(query.message, `Failed query: ${query.query}`),
    error.message,
  );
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
 * @returns The error itself, or a description of it when printing it would print a query's parameters or a row.
 */
function printable(error: unknown): unknown {
  if (error instanceof Error) {
    const chain = causes(error);
    const queries = chain.filter(isQueryError);
    const carriesValues = queries.length > 0 || chain.some(isDriverError);
    if (carriesValues) {
      return chain.map((link) => withoutValues(link, queries)).join('\nCaused by: ');
    }
  }
  return error;
}

/**
 * Finds what an error was before GraphQL wrapped it. A field resolved through a wrapper of its own, such as a
 * permission layer, arrives wrapped twice, and only the innermost error carries the cause and the real stack.
 *
 * @param error - A masked error.
 * @returns The innermost original error.
 */
function rootCause(error: GraphQLError): unknown {
  let cause: unknown = error.originalError;
  while (cause instanceof GraphQLError && cause.originalError !== undefined) {
    cause = cause.originalError;
  }
  return cause;
}

/**
 * Picks the fields for a logged error. A masked one gives its path and its cause, which carries the real stack.
 *
 * @param error - What was logged.
 * @returns The fields: `error`, and `path` for a masked error.
 */
function describe(error: unknown): LogFields {
  if (error === undefined) {
    return {};
  }
  const isMasked = error instanceof GraphQLError && error.originalError !== undefined;
  if (isMasked === false) {
    return { error: printable(error) };
  }
  const path = error.path?.join('.');
  return { ...(path === undefined ? {} : { path }), error: printable(rootCause(error)) };
}

/**
 * Says whether a value is worth a place in a line.
 *
 * @param value - The value.
 * @returns false for nothing and the empty string.
 */
function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/**
 * Builds Yoga's logger on the app's `Logger`: warnings and errors, each with the `[graphql]` tag and its request's id.
 *
 * @param [log] - Where the lines go. Each has `requestId`, and a failure has `error` and, when masked, `path`.
 * @returns The logger, for Yoga's `logging`.
 *
 * @remarks
 * The level is fixed, so `LOG_LEVEL` and `DEBUG` in the environment cannot turn on lines that describe requests.
 * An attribute that is not named here is never passed on, since operation variables carry sign-in tokens, and a failed
 * query is described without its parameters.
 */
export function graphqlLogger(log: Logger = consoleLogger): YogaLogger {
  return keepErrors(
    new YogaLogger({
      level: 'warn',
      writers: [
        {
          write: (level, attributes, message) => {
            const { err, requestId }: LineAttributes = Array.isArray(attributes) ? {} : (attributes ?? {});
            const said = isPresent(message) ? message : err === undefined ? undefined : 'an operation failed';
            const line = [TAG, said].filter(isPresent).join(' ');
            const fields: LogFields = { ...(isPresent(requestId) ? { requestId } : {}), ...describe(err) };
            if (level === 'error') {
              log.error(line, fields);
              return;
            }
            log.warn(line, fields);
          },
        },
      ],
    }),
  );
}

/** Yoga's `requestId` option: each request gets an id of ours, never one the caller chose. */
export const REQUEST_ID = Object.freeze({ trustHeader: false });
