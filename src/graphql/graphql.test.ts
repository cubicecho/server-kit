import { inspect } from 'node:util';
import { DrizzleQueryError } from 'drizzle-orm';
import { buildSchema, GraphQLError, isObjectType, parse } from 'graphql';
import { createSchema, createYoga } from 'graphql-yoga';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  assertWithinLimits,
  badInput,
  ErrorCode,
  errorMessage,
  graphqlLogger,
  OPERATION_LIMIT_DEFAULTS,
  parseOrThrow,
  REQUEST_ID,
  requireAuth,
  useOperationLimits,
} from './index.ts';

const { maxAliases, maxDepth, maxCost } = OPERATION_LIMIT_DEFAULTS;
const ran = vi.fn();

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
 * A server whose list is priced by its limit, as drizzle-graphql prices one.
 *
 * @returns The Yoga instance.
 */
function serve() {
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
  return createYoga({ schema, logging: graphqlLogger, requestId: REQUEST_ID, plugins: [useOperationLimits()] });
}

/**
 * Sends one operation over HTTP.
 *
 * @param query - The operation.
 * @param [headers] - Headers besides the content type.
 * @returns The status, the body as text, and the request id.
 */
async function send(query: string, headers: Record<string, string> = {}) {
  const response = await serve().fetch('http://test/graphql', {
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
  ])('refuses one that is %s as a 400, and runs nothing', async (_name, query) => {
    const { status, text } = await send(query);
    expect(status).toBe(400);
    expect(JSON.parse(text).errors[0].extensions.code).toBe(ErrorCode.QueryTooComplex);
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

  it('leaves a missing variable for execution to report', () => {
    const document = parse('query ($n: Int!) { a(n: $n) }');
    expect(() => assertWithinLimits({ schema, document })).not.toThrow();
  });
});

describe('errors', () => {
  it('masks an unexpected one and logs its cause, and passes a coded one through', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const masked = await send('{ broken }', { 'x-request-id': 'chosen-by-the-caller' });
    expect(masked.text).not.toContain('on fire');
    expect(masked.id).not.toBe('chosen-by-the-caller');
    const [line] = log.mock.calls;
    expect(line?.slice(0, 2)).toEqual(['[graphql]', masked.id]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(line).toContain('broken');
    const cause = line?.at(-1);
    expect(cause).toBeInstanceOf(Error);
    expect(cause).toMatchObject({ message: 'the database is on fire' });
    expect(cause.stack).toContain('graphql.test.ts');
    log.mockClear();
    const coded = JSON.parse((await send('{ refused }')).text);
    expect(coded.errors[0]).toMatchObject({
      message: 'Title cannot be empty.',
      extensions: { code: 'BAD_USER_INPUT' },
    });
    expect(log).not.toHaveBeenCalled();
  });

  it.each(['badQuery', 'wrapped'])('logs %s without the values it carried', async (field) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await send(`{ ${field} }`);
    expect(log).toHaveBeenCalledTimes(1);
    const printed = inspect(log.mock.calls, { depth: null });
    expect(printed).not.toContain('hunter2');
    expect(printed).toContain('insert into "users" values ($1)');
    expect(printed).toContain('users_email" (23505)');
    expect(printed).toContain('graphql.test.ts');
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

describe('parseOrThrow', () => {
  it('takes a zod schema, and reports its first issue', () => {
    const schema = z.object({ title: z.string().trim().min(1, 'Title cannot be empty.') });
    const parsed: { title: string } = parseOrThrow(schema, { title: ' a ' });
    expect(parsed).toEqual({ title: 'a' });
    expect(() => parseOrThrow(schema, { title: '' })).toThrow('Title cannot be empty.');
  });
});
