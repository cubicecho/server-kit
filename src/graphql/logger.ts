import { GraphQLError } from 'graphql';
import { Logger as YogaLogger } from 'graphql-yoga';
import { consoleLogger, type LogFields, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';

/** What every line this logger writes starts with. */
const TAG = '[graphql]';
/** What Yoga logs a line with. */
interface LineAttributes {
  /** The error, when there is one. */
  err?: unknown;
  /** Which request the line belongs to. The response carries it as `x-request-id`. */
  requestId?: unknown;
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
    return { error: serializeError(error) };
  }
  const path = error.path?.join('.');
  return { ...(path === undefined ? {} : { path }), error: serializeError(rootCause(error)) };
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
