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

/**
 * A query drizzle could not run. Its `params`, and its message when `paramsInErrors` is on, hold the values, which can
 * be secrets. Its cause is the driver's error, whose `detail` can hold the whole row.
 */
interface QueryError extends Error {
  query: string;
}

/** What `serializeError` made, so a second pass hands it back as it is. */
const serialized = new WeakSet<object>();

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
 * Finds what caused an error. A GraphQLError's cause is its `originalError`: drizzle-graphql hands a failed query on
 * inside one. It is read by shape, so that this entry does not import graphql.
 *
 * @param error - The error.
 * @returns Its cause, or undefined.
 */
function causeOf(error: Error): unknown {
  if (error.cause !== undefined) {
    return error.cause;
  }
  return 'originalError' in error ? error.originalError : undefined;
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
  while (next instanceof Error && chain.includes(next) === false && chain.length < MAX_CHAIN) {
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
function withoutValues(error: Error, queries: QueryError[]): SerializedError {
  const message = queries.reduce(
    (text, query) => text.replaceAll(query.message, `Failed query: ${query.query}`),
    error.message,
  );
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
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
  const header = `${error.name}: ${message}${code === undefined ? '' : ` (${code})`}`;
  return { name: error.name, message, ...(code === undefined ? {} : { code }), stack: [header, ...frames].join('\n') };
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
 * row. A thrown value that is not an `Error` is kept as `String(value)`.
 */
export function serializeError(error: unknown): SerializedError {
  if (isSerializedError(error)) {
    return error;
  }
  if (error instanceof Error === false) {
    const message = String(error);
    return mark({ name: typeof error, message, stack: message });
  }
  const chain = causes(error);
  const queries = chain.filter(isQueryError);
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
