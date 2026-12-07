import { inspect } from 'node:util';
import { PGlite } from '@electric-sql/pglite';
import { DrizzleQueryError } from 'drizzle-orm';
import { pgTable, text } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { buildSchema, GraphQLError, isObjectType, parse } from 'graphql';
import { createSchema, createYoga } from 'graphql-yoga';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { fromPino, type Logger } from '../log/index.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  assertWithinLimits,
  badInput,
  codedError,
  ErrorCode,
  errorMessage,
  graphqlLogger,
  OPERATION_LIMIT_DEFAULTS,
  parseOrThrow,
  parseWithinLimits,
  REQUEST_ID,
  rateLimited,
  requireAuth,
  unauthenticated,
  unavailable,
  upstreamFailed,
  upstreamTimeout,
  useOperationLimits,
} from './index.ts';

const { maxAliases, maxDepth, maxCost, maxTokens } = OPERATION_LIMIT_DEFAULTS;
const ran = vi.fn();

/** A table whose check refuses a long token, so a real insert fails with the row in the driver's `detail`. */
const sessions = pgTable('sessions', { token: text('token').notNull() });
const client = new PGlite('memory://');
const db = drizzle({ client });

beforeAll(async () => {
  await client.exec('create table sessions (token text not null constraint short_token check (length(token) < 3))');
});

/**
 * What a driver throws for a duplicate, as drizzle passes it on.
 *
 * @returns The error, with a secret in its detail and parameters.
 */
function queryError() {
  const driver = Object.assign(new Error('duplicate key value violates unique constraint "users_email"'), {
    code: '23505',
    detail: 'Key (email)=(hunter2) already exists.',
  });
  return new DrizzleQueryError('insert into "users" values ($1)', ['x\n    at hunter2'], driver);
}

/**
 * What a query error looks like when drizzle's `paramsInErrors` is on: its message carries the values.
 *
 * @returns The error.
 */
function queryErrorWithValues() {
  const driver = Object.assign(new Error('duplicate key value violates unique constraint "users_email"'), {
    code: '23505',
  });
  return new DrizzleQueryError('insert into "users" values ($1)', ['hunter2'], driver);
}

/**
 * A server whose list is priced by its limit, as drizzle-graphql prices one.
 *
 * @param [log] - Where its lines go, when not the console.
 * @returns The Yoga instance.
 */
function serve(log?: Logger) {
  const schema = createSchema({
    typeDefs: /* GraphQL */ `
      type Node {
        id: ID
        next: Node
        list(limit: Int): [Node]
      }
      type Query {
        node: Node
        list(limit: Int): [Node]
        broken: String
        refused: String
        badQuery: String
        wrapped: String
        rewrapped: String
        deepWrapped: String
        restated: String
        realQuery: String
        driverOnly: String
        postgresJs: String
      }
      type Subscription {
        node: Node
      }
    `,
    resolvers: {
      Query: {
        node: () => {
          ran();
          return {};
        },
        list: () => [],
        broken: () => {
          throw new Error('the database is on fire');
        },
        badQuery: () => {
          throw queryError();
        },
        wrapped: () => {
          throw new Error('could not save', { cause: queryError() });
        },
        // As a permission layer resolves a field: graphql-js wraps this one again, so the query is two levels down.
        rewrapped: () => {
          throw new GraphQLError('could not read', { originalError: queryError() });
        },
        // As drizzle-graphql hands a failed query on: a GraphQLError holding it, itself the cause of the app's error.
        deepWrapped: () => {
          throw new Error('could not list', {
            cause: new GraphQLError('list failed', { originalError: queryError() }),
          });
        },
        // As better-auth wraps one: its own message repeats the query error's, values and all.
        restated: () => {
          const failed = queryErrorWithValues();
          throw new Error(`could not create the user: ${failed.message}`, { cause: failed });
        },
        // A driver's own error, with no drizzle around it.
        driverOnly: async () => {
          await client.query('insert into sessions (token) values ($1)', ['hunter2']);
          return 'saved';
        },
        // What postgres-js throws: the row in `detail`, the values in `parameters`.
        postgresJs: () => {
          const driver = Object.assign(new Error('duplicate key value violates unique constraint "users_email"'), {
            severity: 'ERROR',
            code: '23505',
            detail: 'Key (email)=(hunter2) already exists.',
            query: 'insert into "users" values ($1)',
            parameters: ['hunter2'],
          });
          throw new Error('could not save', { cause: driver });
        },
        realQuery: async () => {
          await db.insert(sessions).values({ token: 'hunter2' });
          return 'saved';
        },
        refused: () => {
          throw badInput('Title cannot be empty.');
        },
      },
      Subscription: {
        node: {
          subscribe: async function* () {
            ran();
            yield { node: {} };
          },
        },
      },
    },
  });
  for (const name of ['Query', 'Node']) {
    const type = schema.getType(name);
    const list = isObjectType(type) ? type.getFields().list : undefined;
    if (list !== undefined) {
      list.extensions = {
        complexity: ({ args, childComplexity }: { args: { limit?: number }; childComplexity: number }) =>
          (args.limit ?? 1) * childComplexity,
      };
    }
  }
  return createYoga({ schema, logging: graphqlLogger(log), requestId: REQUEST_ID, plugins: [useOperationLimits()] });
}

/**
 * Sends one operation over HTTP.
 *
 * @param query - The operation.
 * @param [headers] - Headers besides the content type.
 * @param [log] - Where the server's lines go, when not the console.
 * @returns The status, the body as text, and the request id.
 */
async function send(query: string, headers: Record<string, string> = {}, log?: Logger) {
  const response = await serve(log).fetch('http://test/graphql', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ query }),
  });
  return { status: response.status, text: await response.text(), id: response.headers.get('x-request-id') };
}

/**
 * A selection that many levels deep.
 *
 * @param levels - The depth, counting the operation.
 * @returns The selection's text.
 */
const nested = (levels: number) => `${'next { '.repeat(levels - 2)}id ${'} '.repeat(levels - 2)}`;

afterEach(() => {
  vi.restoreAllMocks();
  ran.mockClear();
});

describe('useOperationLimits, over HTTP on Yoga 6', () => {
  it('lets an ordinary operation run', async () => {
    expect((await send('{ node { id } }')).status).toBe(200);
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['too deep', `{ node { ${nested(maxDepth + 1)} } }`],
    ['too aliased', `{ ${Array.from({ length: maxAliases + 1 }, (_, n) => `a${n}: node { id }`).join(' ')} }`],
    ['too costly', `{ node { id } list(limit: ${maxCost}) { id list(limit: 2) { id } } }`],
    // Every field is free, so only the count of selections can refuse it: past the 10,000 the pricer will walk.
    ['too big to price', `{ node { ${'...F '.repeat(100)}} } fragment F on Node { ${'__typename '.repeat(101)}}`],
    // `{`, `node`, `{`, the ids and two `}`: past the limit while it is read, before validation sees it.
    ['too long', `{ node { ${'id '.repeat(maxTokens - 3)}} }`],
  ])('refuses one that is %s as a 400, and runs nothing', async (_name, query) => {
    const { status, text } = await send(query);
    expect(status).toBe(400);
    expect(JSON.parse(text).errors[0].extensions.code).toBe(ErrorCode.QueryTooComplex);
    expect(ran).not.toHaveBeenCalled();
  });

  it('reads a document of maxTokens tokens, and refuses one more as a 400 whatever the client accepts', async () => {
    // `{`, the fields and `}`. `__typename` is free, so only the token limit could refuse it.
    const ofLength = (tokens: number) => `{ ${'__typename '.repeat(tokens - 2)}}`;
    expect((await send(ofLength(maxTokens))).status).toBe(200);
    for (const accept of ['application/json', 'application/graphql-response+json']) {
      const { status, text } = await send(ofLength(maxTokens + 1), { accept });
      expect(status).toBe(400);
      expect(JSON.parse(text).errors[0]).toMatchObject({
        message: `A query may have at most ${maxTokens} tokens.`,
        extensions: { code: ErrorCode.QueryTooComplex },
      });
    }
  });

  it('parses within the limits outside Yoga', () => {
    expect(parseWithinLimits('{ a b }', { maxTokens: 4 }).definitions).toHaveLength(1);
    expect(() => parseWithinLimits('{ a b c }', { maxTokens: 4 })).toThrow(
      expect.objectContaining({ extensions: expect.objectContaining({ code: ErrorCode.QueryTooComplex }) }),
    );
    expect(() => parseWithinLimits('{ a', { maxTokens: 4 })).toThrow(/Syntax Error/);
  });

  it("holds the token limit at the parse, for a door that takes Yoga's parse through getEnveloped", () => {
    const query = `{ ${'__typename '.repeat(maxTokens)}}`;
    const { parse: parseEnveloped } = serve().getEnveloped({ params: { query } });
    expect(() => parseEnveloped(query)).toThrow(
      expect.objectContaining({
        message: `A query may have at most ${maxTokens} tokens.`,
        extensions: expect.objectContaining({ code: ErrorCode.QueryTooComplex }),
      }),
    );
    expect(parseEnveloped('{ __typename }').definitions).toHaveLength(1);
  });

  it('leaves an operation name the document lacks for a subscribe through getEnveloped to report', async () => {
    const query = 'subscription { node { id } }';
    const {
      schema,
      parse: parseEnveloped,
      subscribe,
      contextFactory,
    } = serve().getEnveloped({
      params: { query, operationName: 'Missing' },
    });
    const contextValue = await contextFactory();
    const document = parseEnveloped(query);
    // Yoga's executor's own answer, not a TypeError from pricing.
    expect(() => subscribe({ schema, document, operationName: 'Missing', contextValue })).toThrow(
      'Must provide an operation.',
    );
    expect(ran).not.toHaveBeenCalled();
  });

  it('refuses a subscription that is too deep, and starts nothing', async () => {
    const query = `subscription { node { ${nested(maxDepth + 1)} } }`;
    const { text } = await send(query, { accept: 'text/event-stream' });
    expect(text).toContain(ErrorCode.QueryTooComplex);
    expect(ran).not.toHaveBeenCalled();
  });

  it('starts a subscription within the limits', async () => {
    await send('subscription { node { id } }', { accept: 'text/event-stream' });
    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe('assertWithinLimits', () => {
  const schema = buildSchema('type Query { a(n: Int!): Int b: Int c: Int }');

  it('prices __typename at nothing, and takes overrides', () => {
    const document = parse('{ __typename b c }');
    expect(() => assertWithinLimits({ schema, document }, { maxCost: 2 })).not.toThrow();
    expect(() => assertWithinLimits({ schema, document }, { maxCost: 1 })).toThrow(/costs 2/);
  });

  it('leaves an operation name the document lacks for execution to report', () => {
    expect(() => assertWithinLimits({ schema, document: parse('{ b }'), operationName: 'Named' })).not.toThrow();
    const named = parse('query First { b } query Second { c }');
    expect(() => assertWithinLimits({ schema, document: named, operationName: 'Third' })).not.toThrow();
    expect(() => assertWithinLimits({ schema, document: named, operationName: 'Second' }, { maxCost: 0 })).toThrow(
      /costs 1/,
    );
  });

  it('leaves a missing variable for execution to report', () => {
    const document = parse('query ($n: Int!) { a(n: $n) }');
    expect(() => assertWithinLimits({ schema, document })).not.toThrow();
  });

  describe('depth and aliases', () => {
    const tree = buildSchema('type Query { node: Node } type Node { id: ID child: Node }');
    const limits = { maxDepth: 2, maxAliases: 2, maxCost: 1_000 };
    const check = (query: string) => () => assertWithinLimits({ schema: tree, document: parse(query) }, limits);

    it.each([
      ['nests no deeper than the limit', '{ node { id } }'],
      [
        'adds no level for a fragment, spread or inline',
        '{ node { ...F ... on Node { id } } } fragment F on Node { id }',
      ],
      ['counts nothing under __schema', '{ __schema { types { fields { type { name } } } } }'],
      ['counts no alias of __typename', '{ a: __typename b: __typename c: node { id } }'],
      ['counts aliases up to the limit', '{ a: node { id } b: node { id } }'],
    ])('lets one through that %s', (_name, query) => {
      expect(check(query)).not.toThrow();
    });

    it.each([
      ['too deep', '{ node { child { id } } }', /nest at most 2 levels/],
      ['too deep through a fragment', '{ node { ...F } } fragment F on Node { child { id } }', /nest at most 2/],
      ['too aliased', '{ a: node { id } b: node { id } c: node { id } }', /at most 2 aliases/],
      [
        'too aliased by a field aliased __typename',
        '{ __typename: node { id } x: node { id } y: node { id } }',
        /at most 2 aliases/,
      ],
      [
        'too aliased by a fragment spread again',
        '{ node { ...F } x: node { ...F } } fragment F on Node { a: id }',
        /at most 2 aliases/,
      ],
      [
        'too deep in an operation that is not the one named',
        'query A { node { id } } query B { node { child { id } } }',
        /nest at most 2/,
      ],
    ])('refuses one that is %s', (_name, query, message) => {
      expect(check(query)).toThrow(message);
    });
  });
});

describe('errors', () => {
  it('masks an unexpected one and logs its cause, and passes a coded one through', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const masked = await send('{ broken }', { 'x-request-id': 'chosen-by-the-caller' });
    expect(masked.text).not.toContain('on fire');
    expect(masked.id).not.toBe('chosen-by-the-caller');
    const [line] = log.mock.calls;
    expect(line?.slice(0, 2)).toEqual(['[graphql] an operation failed', { requestId: masked.id, path: 'broken' }]);
    expect(log).toHaveBeenCalledTimes(1);
    const cause = line?.at(-1);
    expect(cause).toMatch(/^Error: the database is on fire\n\s+at /);
    expect(cause).toContain('graphql.test.ts');
    log.mockClear();
    const coded = JSON.parse((await send('{ refused }')).text);
    expect(coded.errors[0]).toMatchObject({
      message: 'Title cannot be empty.',
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['badQuery', 'wrapped', 'rewrapped', 'deepWrapped', 'restated'])(
    'logs %s without the values it carried',
    async (field) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await send(`{ ${field} }`);
      expect(log).toHaveBeenCalledTimes(1);
      const printed = inspect(log.mock.calls, { depth: null });
      expect(printed).not.toContain('hunter2');
      expect(printed).toContain('insert into "users" values ($1)');
      expect(printed).toContain('users_email" (23505)');
      expect(printed).toContain('graphql.test.ts');
    },
  );

  // A driver's own error is thrown from its internals, so its frames are the driver's.
  it.each([
    ['realQuery', 'graphql.test.ts'],
    ['driverOnly', 'pglite'],
  ])('logs %s without the row it was refused for', async (field, frame) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { text } = await send(`{ ${field} }`);
    expect(text).not.toContain('saved');
    expect(log).toHaveBeenCalledTimes(1);
    const printed = inspect(log.mock.calls, { depth: null });
    expect(printed).not.toContain('hunter2');
    expect(printed).toContain('short_token');
    expect(printed).toContain(frame);
  });

  it("logs a driver's error without its detail or parameters", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await send('{ postgresJs }');
    expect(log).toHaveBeenCalledTimes(1);
    const printed = inspect(log.mock.calls, { depth: null });
    expect(printed).not.toContain('hunter2');
    expect(printed).toContain('users_email" (23505)');
    expect(printed).toContain('graphql.test.ts');
  });

  it("hands the app's logger the request id, the path and the cause, at error", async () => {
    const log = recordingLogger();
    const { id } = await send('{ broken }', {}, log);
    expect(log.lines).toEqual([
      {
        level: 'error',
        message: '[graphql] an operation failed',
        fields: {
          requestId: id,
          path: 'broken',
          error: expect.objectContaining({ message: 'the database is on fire' }),
        },
      },
    ]);
  });

  it.each(['badQuery', 'wrapped', 'deepWrapped', 'realQuery', 'postgresJs'])(
    "hands the app's logger %s without the values it carried",
    async (field) => {
      const log = recordingLogger();
      await send(`{ ${field} }`, {}, log);
      expect(log.lines).toHaveLength(1);
      const [line] = log.lines;
      expect(line?.fields?.error).toMatchObject({ name: expect.any(String), stack: expect.any(String) });
      expect(inspect(log.lines, { depth: null })).not.toContain('hunter2');
    },
  );

  it('hands pino the line as (fields, message), with the error as err and no values', async () => {
    const calls: unknown[][] = [];
    const pino = {
      info: (...args: unknown[]) => calls.push(['info', ...args]),
      warn: (...args: unknown[]) => calls.push(['warn', ...args]),
      error: (...args: unknown[]) => calls.push(['error', ...args]),
    };
    const response = await serve(fromPino(pino)).fetch('http://test/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '{ badQuery }' }),
    });
    await response.text();
    const id = response.headers.get('x-request-id');
    expect(calls).toEqual([
      [
        'error',
        { requestId: id, path: 'badQuery', err: expect.objectContaining({ name: 'DrizzleQueryError' }) },
        '[graphql] an operation failed',
      ],
    ]);
    expect(inspect(calls, { depth: null })).not.toContain('hunter2');
  });

  it('logs nothing about an ordinary request, whatever the environment asks for', async () => {
    vi.stubEnv('DEBUG', '1');
    const lines = (['error', 'warn', 'info', 'log', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    await send('{ node { id } }');
    for (const line of lines) {
      expect(line).not.toHaveBeenCalled();
    }
    vi.unstubAllEnvs();
  });

  it('reads who is signed in', () => {
    expect(requireAuth({ userId: 'u' })).toBe('u');
    for (const userId of [undefined, null, '']) {
      expect(() => requireAuth({ userId })).toThrow(GraphQLError);
    }
  });

  it('reads the message of anything thrown', () => {
    expect(errorMessage(new Error('no'))).toBe('no');
    expect(errorMessage('no')).toBe('no');
    expect(errorMessage(undefined)).toBe('undefined');
  });

  it('reads the chain of causes, outermost first', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
    const failed = new DrizzleQueryError('select 1', undefined, refused);
    expect(errorMessage(new Error('Database is not ready', { cause: failed }))).toBe(
      'Database is not ready: Failed query: select 1: connect ECONNREFUSED 127.0.0.1:5432',
    );
  });

  it('says a message once, and stops at a cycle', () => {
    const inner = new Error('timed out');
    const outer = new Error('timed out', { cause: inner });
    inner.cause = outer;
    expect(errorMessage(outer)).toBe('timed out');
    expect(errorMessage(new Error('a', { cause: new Error('b', { cause: 'c' }) }))).toBe('a: b: c');
  });

  it('lets an AggregateError with no message speak for its errors', () => {
    const v6 = Object.assign(new Error('connect ECONNREFUSED ::1:5432'), { code: 'ECONNREFUSED' });
    const v4 = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), { code: 'ECONNREFUSED' });
    expect(errorMessage(new AggregateError([v6, v4, v4]))).toBe(
      'connect ECONNREFUSED ::1:5432, connect ECONNREFUSED 127.0.0.1:5432',
    );
    expect(errorMessage(new AggregateError([v6], 'All attempts failed'))).toBe('All attempts failed');
  });

  it('gives the code, then the name, of an Error with no message', () => {
    expect(errorMessage(Object.assign(new Error(''), { code: 'ECONNRESET' }))).toBe('ECONNRESET');
    expect(errorMessage(new TypeError(''))).toBe('TypeError');
    expect(errorMessage(new Error('Request failed', { cause: Object.assign(new Error(''), { code: 'EPIPE' }) }))).toBe(
      'Request failed: EPIPE',
    );
  });

  it('reads only messages, never the values a failed query carried', () => {
    const driver = Object.assign(new Error('new row violates check constraint "sessions_token"'), {
      detail: 'Failing row contains (hunter2).',
      query: 'insert into "sessions" values ($1)',
      parameters: ['hunter2'],
    });
    const failed = new DrizzleQueryError('insert into "sessions" values ($1)', undefined, driver);
    const message = errorMessage(failed);
    expect(message).toBe(
      'Failed query: insert into "sessions" values ($1): new row violates check constraint "sessions_token"',
    );
    expect(message).not.toContain('hunter2');
  });
});

describe('coded errors', () => {
  it('builds each upstream failure with its code', () => {
    expect(upstreamFailed('The registry answered 500.').extensions).toEqual({ code: ErrorCode.UpstreamFailed });
    expect(upstreamTimeout('The server did not answer.').extensions).toEqual({ code: ErrorCode.UpstreamTimeout });
    expect(unavailable('It is restarting.').extensions).toEqual({ code: ErrorCode.Unavailable });
    expect(ErrorCode.Internal).toBe('INTERNAL_SERVER_ERROR');
  });

  it('puts diagnostics in extensions.detail, and leaves out an empty one', () => {
    expect(upstreamFailed('It crashed.', 'stderr: out of memory').extensions).toEqual({
      code: ErrorCode.UpstreamFailed,
      detail: 'stderr: out of memory',
    });
    expect(badInput('No.', '').extensions).toEqual({ code: ErrorCode.BadUserInput });
    expect(unauthenticated(undefined, 'expired').extensions).toEqual({
      code: ErrorCode.Unauthenticated,
      detail: 'expired',
    });
    expect(rateLimited('Slow down.', 30, 'per address').extensions).toEqual({
      code: ErrorCode.TooManyRequests,
      retryAfter: 30,
      detail: 'per address',
    });
  });

  it("builds an error with an app's own code and extensions, the code winning", () => {
    const AppErrorCode = { ...ErrorCode, Paused: 'PAUSED' } as const;
    const error = codedError(AppErrorCode.Paused, 'The workspace is paused.', {
      reason: 'billing',
      code: 'IGNORED',
      detail: 'since Monday',
    });
    expect(error.message).toBe('The workspace is paused.');
    expect(error.extensions).toEqual({ code: 'PAUSED', reason: 'billing', detail: 'since Monday' });
    expect(codedError(ErrorCode.Conflict, 'Already paired.').extensions).toEqual({ code: ErrorCode.Conflict });
  });
});

describe('parseOrThrow', () => {
  const schema = z.object({
    title: z.string().trim().min(1, 'Title cannot be empty.'),
    transport: z.object({ url: z.url('Invalid URL') }),
  });
  const valid = { title: ' a ', transport: { url: 'https://example.com' } };

  it('takes a zod schema and returns what it parses to', () => {
    const parsed: { title: string } = parseOrThrow(schema, valid);
    expect(parsed).toMatchObject({ title: 'a' });
  });

  it('names the field of the first issue, and lists every issue in extensions.detail', () => {
    const refusal = (() => {
      try {
        parseOrThrow(schema, { title: '', transport: { url: 'nope' } });
      } catch (error) {
        return error;
      }
    })();
    expect(refusal).toBeInstanceOf(GraphQLError);
    expect(refusal).toMatchObject({
      message: 'title: Title cannot be empty.',
      extensions: {
        code: ErrorCode.BadUserInput,
        detail: 'title: Title cannot be empty.; transport.url: Invalid URL',
      },
    });
  });

  it('names what was parsed when given a label', () => {
    expect(() => parseOrThrow(schema, { ...valid, transport: { url: 'nope' } }, 'Install')).toThrow(
      'Install is invalid (transport.url: Invalid URL).',
    );
    expect(() => parseOrThrow(schema, { ...valid, title: '' }, 'Install')).toThrow(
      'Install is invalid (title: Title cannot be empty).',
    );
  });

  it('gives the message alone for an issue with the value itself', () => {
    expect(() => parseOrThrow(z.string('Expected text'), 1)).toThrow(
      expect.objectContaining({
        message: 'Expected text',
        extensions: { code: ErrorCode.BadUserInput, detail: 'Expected text' },
      }),
    );
    expect(() => parseOrThrow(z.string('Expected text'), 1, 'Name')).toThrow('Name is invalid (Expected text).');
  });

  it('takes a parser that gives no path, and one that gives no issue', () => {
    const fails = (issues: { message: string }[]) => ({
      safeParse: () => ({ success: false as const, error: { issues } }),
    });
    expect(() => parseOrThrow(fails([{ message: 'Bad.' }]), 1)).toThrow('Bad.');
    expect(() => parseOrThrow(fails([]), 1)).toThrow('That input is not valid.');
  });
});
