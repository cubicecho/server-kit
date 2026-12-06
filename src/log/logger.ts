import { errorText, serializeError } from './serialize.ts';

/**
 * What a line carries besides its message: a plain record. What went wrong goes in `error`, as it was thrown; the logger
 * passes it through `serializeError`, so its chain arrives without a value it carried.
 */
export interface LogFields {
  /** What went wrong, when something did. */
  error?: unknown;
  [field: string]: unknown;
}

/** Where every kit function that logs sends its lines. The app makes one and passes it to each. */
export interface Logger {
  /** Something an operator may want to know: a database created, a shutdown under way. */
  info(message: string, fields?: LogFields): void;
  /** Something worth a look that the server carries on through: a retry, a server newer than tested. */
  warn(message: string, fields?: LogFields): void;
  /** Something that failed: a request, a health check, a shutdown. */
  error(message: string, fields?: LogFields): void;
}

/** The levels a `Logger` has. */
type Level = keyof Logger;

/**
 * Lays a line out for the console: the message, the other fields when there are any, then the error as text, each of its
 * chain with its frames and none of its values.
 *
 * @param message - The message.
 * @param [fields] - The fields.
 * @returns The arguments to print.
 */
function consoleLine(message: string, fields: LogFields = {}): unknown[] {
  const { error, ...rest } = fields;
  const hasRest = Object.keys(rest).length > 0;
  return [message, ...(hasRest ? [rest] : []), ...(error === undefined ? [] : [errorText(serializeError(error))])];
}

/**
 * Writes to the console: `info` to `console.info`, `warn` to `console.warn`, `error` to `console.error`. What every kit
 * function uses when it is given no `log`.
 */
export const consoleLogger: Logger = Object.freeze({
  info: (message: string, fields?: LogFields) => console.info(...consoleLine(message, fields)),
  warn: (message: string, fields?: LogFields) => console.warn(...consoleLine(message, fields)),
  error: (message: string, fields?: LogFields) => console.error(...consoleLine(message, fields)),
});

/** The part of a pino logger `fromPino` uses. pino itself is never imported. */
export interface PinoLike {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

/**
 * Wraps a pino logger, or a child of one, as a `Logger`. The fields become pino's merging object and the message its
 * second argument; `error` is passed as `err`, through `serializeError`, so pino gets the chain without its values.
 *
 * @param pino - The pino logger.
 * @returns The logger.
 */
export function fromPino(pino: PinoLike): Logger {
  const forward =
    (level: Level) =>
    (message: string, fields: LogFields = {}): void => {
      const { error, ...rest } = fields;
      pino[level](error === undefined ? rest : { ...rest, err: serializeError(error) }, message);
    };
  return Object.freeze({ info: forward('info'), warn: forward('warn'), error: forward('error') });
}
