/** A line of a stack that names a place in the code. */
const FRAME = /^\s+at /;
/** Where drizzle keeps a class's name, which survives minifying, as `instanceof` across two copies of drizzle does not. */
const ENTITY_KIND = Symbol.for('drizzle:entityKind');
const QUERY_ERROR_KIND = 'DrizzleQueryError';
/** How many errors of a chain are kept. A longer chain is a loop that slipped past the check, or noise. */
const MAX_CHAIN = 10;

/** An error with nothing in it that can quote a row: what every kit line carries in `fields.error`. */
export interface SerializedError {
  /** The error's class, such as `TypeError` or `PostgresError`. */
  name: string;
  /** Its message, with a failed query's parameters taken out. */
  message: string;
  /** Its code, a SQLSTATE or a Node or kit code, when it has one. */
  code?: string;
  /** `name: message (code)`, then the frames of its stack. */
  stack: string;
  /** What caused it, the same way. */
  cause?: SerializedError;
}

/** The description of a value `serializeError` could not read at all, such as a revoked proxy. */
const UNSERIALIZABLE: Readonly<Pick<SerializedError, 'name' | 'message'>> = Object.freeze({
  name: 'unknown',
  message: '[unserializable]',
});

/**
 * A query drizzle could not run: its message, which holds the values when `paramsInErrors` is on, and its SQL, which
 * has placeholders. Its `params` can be secrets, and its cause is the driver's error, whose `detail` can hold the row.
 */
interface FailedQuery {
  message: string;
  query: string;
}

/** What `serializeError` made, so a second pass hands it back as it is. */
const serialized = new WeakSet<object>();

/**
 * Reads a property that may be a getter that throws, or sit on a revoked proxy.
 *
 * @param target - The value, which may not be an object.
 * @param key - The property.
 * @returns Its value, or undefined when there is none or it cannot be read.
 */
function read(target: unknown, key: PropertyKey): unknown {
  const isObject = (typeof target === 'object' && target !== null) || typeof target === 'function';
  if (isObject === false) {
    return undefined;
  }
  try {
    return Reflect.get(target, key);
  } catch {
    return undefined;
  }
}

/**
 * Reads a property that should be text.
 *
 * @param target - The value.
 * @param key - The property.
 * @returns Its value when it is a string, or undefined.
 */
function readText(target: unknown, key: PropertyKey): string | undefined {
  const value = read(target, key);
  return typeof value === 'string' ? value : undefined;
}

/**
 * Says whether a value is an `Error`, without throwing on a revoked proxy, which `instanceof` does.
 *
 * @param value - Any value.
 * @returns Whether it is one.
 */
function isError(value: unknown): value is Error {
  try {
    return value instanceof Error;
  } catch {
    return false;
  }
}

/**
 * Writes a thrown value that is not an `Error` as text: its `String`, or its tag when it has no way to become one (an
 * object with no prototype).
 *
 * @param value - The value.
 * @returns The text.
 */
function textOf(value: unknown): string {
  try {
    return String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * Reads drizzle's failed query from an error. It goes by drizzle's entity kind, so that this entry does not import
 * drizzle: not by `params`, which drizzle leaves undefined unless `paramsInErrors` is set, and which a driver's own
 * error can carry too (PGlite's does).
 *
 * @param error - Any error.
 * @returns Its message and SQL when drizzle threw it for a failed query, or undefined.
 */
function failedQueryOf(error: Error): FailedQuery | undefined {
  const kind = read(read(error, 'constructor'), ENTITY_KIND);
  const message = readText(error, 'message');
  const query = readText(error, 'query');
  const isQueryError = kind === QUERY_ERROR_KIND && message !== undefined && query !== undefined;
  return isQueryError ? { message, query } : undefined;
}

/**
 * Finds what caused an error. A GraphQLError's cause is its `originalError`: drizzle-graphql hands a failed query on
 * inside one. It is read by shape, so that this entry does not import graphql.
 *
 * @param error - The error.
 * @returns Its cause, or undefined.
 */
function causeOf(error: Error): unknown {
  return read(error, 'cause') ?? read(error, 'originalError');
}

/**
 * Lists an error and what caused it, outermost first, each once and at most `MAX_CHAIN` of them.
 *
 * @param error - The outermost error.
 * @returns Them.
 */
function causes(error: Error): Error[] {
  const chain: Error[] = [];
  let next: unknown = error;
  while (isError(next) && chain.includes(next) === false && chain.length < MAX_CHAIN) {
    chain.push(next);
    next = causeOf(next);
  }
  return chain;
}

/**
 * Describes one error of a chain without any value it carried. A driver's `detail`, `where` and parameters are never
 * read, nor any other property; a wrapper that repeats a failed query's message has it replaced by the query alone,
 * whose text has placeholders, never values. The stack keeps only its frames, after the message.
 *
 * @param error - The error.
 * @param queries - The chain's failed queries.
 * @returns It, without a cause.
 */
function withoutValues(error: Error, queries: FailedQuery[]): SerializedError {
  const original = readText(error, 'message') ?? '';
  const message = queries.reduce(
    (text, query) => text.replaceAll(query.message, `Failed query: ${query.query}`),
    original,
  );
  const name = readText(error, 'name') ?? 'Error';
  const code = readText(error, 'code');
  const stack = readText(error, 'stack') ?? '';
  // After the message: a value in it can have a line that looks like a frame.
  const start = stack.lastIndexOf(original);
  const isRewritten = start === -1;
  const frames = isRewritten
    ? []
    : stack
        .slice(start + original.length)
        .split('\n')
        .filter((line) => FRAME.test(line));
  const header = `${name}: ${message}${code === undefined ? '' : ` (${code})`}`;
  return { name, message, ...(code === undefined ? {} : { code }), stack: [header, ...frames].join('\n') };
}

/**
 * Turns whatever was thrown into a plain object that cannot quote a row: each error of its chain (through `cause` and a
 * GraphQLError's `originalError`) as its name, message, code and frames. What `consoleLogger` and `fromPino` do to
 * `fields.error`, and what a `Logger` of the app's own should do.
 *
 * @param error - Whatever was thrown, or what this returned before.
 * @returns The description. What it returned before comes back as it is.
 *
 * @remarks
 * A driver's message is kept: Postgres's messages name constraints and columns, and its `detail` is where it puts a
 * row. A thrown value that is not an `Error` is kept as `String(value)`, or as its tag (`[object Object]`) when it
 * cannot become a string. It never throws: a property that cannot be read is left out, and a value that cannot be read
 * at all, such as a revoked proxy, is `{ name: 'unknown', message: '[unserializable]' }`.
 */
export function serializeError(error: unknown): SerializedError {
  try {
    return describe(error);
  } catch {
    const { name, message } = UNSERIALIZABLE;
    return mark({ name, message, stack: `${name}: ${message}` });
  }
}

/**
 * Does `serializeError`'s work, which may throw on a value that cannot be read.
 *
 * @param error - Whatever was thrown, or what `serializeError` returned before.
 * @returns The description.
 */
function describe(error: unknown): SerializedError {
  if (isSerializedError(error)) {
    return error;
  }
  if (isError(error) === false) {
    const message = textOf(error);
    return mark({ name: typeof error, message, stack: message });
  }
  const chain = causes(error);
  const queries = chain.map(failedQueryOf).filter((query) => query !== undefined);
  let linked: SerializedError | undefined;
  for (const link of chain.reverse()) {
    const described = withoutValues(link, queries);
    linked = linked === undefined ? described : { ...described, cause: linked };
  }
  return mark(linked ?? withoutValues(error, queries));
}

/**
 * Remembers a description, so it is not described again.
 *
 * @param description - What `serializeError` made.
 * @returns The same object.
 */
function mark(description: SerializedError): SerializedError {
  serialized.add(description);
  return description;
}

/**
 * Says whether a value is what `serializeError` made.
 *
 * @param value - Any value.
 * @returns Whether it came from `serializeError`.
 */
export function isSerializedError(value: unknown): value is SerializedError {
  return typeof value === 'object' && value !== null && serialized.has(value);
}

/**
 * Writes a description as text: each error's stack, joined by `Caused by: `.
 *
 * @param error - The description.
 * @returns The text.
 */
export function errorText(error: SerializedError): string {
  const lines: string[] = [];
  for (let link: SerializedError | undefined = error; link !== undefined; link = link.cause) {
    lines.push(link.stack);
  }
  return lines.join('\nCaused by: ');
}
