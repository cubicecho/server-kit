import { getIntrospectionQuery } from 'graphql';
import { createSchema, createYoga } from 'graphql-yoga';
import { describe, expect, it, vi } from 'vitest';
import { type IntrospectionGateOptions, useIntrospectionGate } from './index.ts';

/** How graphql-js words its refusal. */
const REFUSED = 'GraphQL introspection has been disabled';
const SCHEMA = getIntrospectionQuery();
const ONE_TYPE = '{ __type(name: "Query") { name } }';
const PERSON = 'person';

/** Variables that don't coerce, each one hint away from a name in the schema. */
const MISTYPED = [
  { query: 'query ($s: Status) { todos(s: $s) }', variables: { s: 'ACTIVEX' }, hinted: /"ACTIVE"/ },
  { query: 'query ($f: Filter) { todos(f: $f) }', variables: { f: { secretFeld: 1 } }, hinted: /secretField/ },
  { query: 'subscription ($s: Status) { ticks(s: $s) }', variables: { s: 'ACTIVEX' }, hinted: /"ACTIVE"/ },
];

/** What a test's server hands Yoga. */
type ServerContext = Record<string, unknown>;

/**
 * A server that lets in whoever sends `x-who: person`.
 *
 * @param [options] - Replaces the gate's options.
 * @returns A function posting an operation, with an optional caller and variables, and returning the JSON body.
 */
function serve(options: IntrospectionGateOptions<ServerContext> = { allow: (r) => r.headers.get('x-who') === PERSON }) {
  const yoga = createYoga<ServerContext>({
    schema: createSchema({
      typeDefs: `
        enum Status { ACTIVE ARCHIVED }
        input Filter { status: Status secretField: Int }
        type Query { todos(s: Status, f: Filter): String }
        type Subscription { ticks(s: Status): Int }
      `,
      resolvers: {
        Query: { todos: () => 'x' },
        Subscription: { ticks: { subscribe: async function* () {}, resolve: () => 1 } },
      },
    }),
    plugins: [useIntrospectionGate(options)],
    maskedErrors: false,
  });
  return async (query: string, who?: string, variables?: Record<string, unknown>) => {
    const response = await yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(who === undefined ? {} : { 'x-who': who }) },
      body: JSON.stringify({ query, variables }),
    });
    return response.json();
  };
}

/**
 * Expects a body to be introspection's refusal.
 *
 * @param body - The response body.
 */
function expectRefused(body: { data?: unknown; errors?: { message: string }[] }): void {
  expect(body.data).toBeUndefined();
  expect(body.errors?.[0]?.message).toContain(REFUSED);
}

describe('useIntrospectionGate', () => {
  it('answers whoever allow lets in', async () => {
    const ask = serve();
    expect((await ask(SCHEMA, PERSON)).data.__schema.queryType.name).toBe('Query');
    expect((await ask(ONE_TYPE, PERSON)).data.__type.name).toBe('Query');
  });

  it('refuses everyone else, by __schema, __type and a fragment', async () => {
    const ask = serve();
    for (const who of [undefined, 'app']) {
      expectRefused(await ask(SCHEMA, who));
      expectRefused(await ask(ONE_TYPE, who));
      expectRefused(await ask('{ ...Peek } fragment Peek on Query { hidden: __schema { queryType { name } } }', who));
    }
  });

  it('refuses nobody what a person was just answered, from the validation cache', async () => {
    const ask = serve();
    expect((await ask(ONE_TYPE, PERSON)).data.__type.name).toBe('Query');
    expectRefused(await ask(ONE_TYPE));
    expect((await ask(ONE_TYPE, PERSON)).data.__type.name).toBe('Query');
  });

  it('refuses everyone with no allow, without asking anything', async () => {
    const ask = serve({});
    expectRefused(await ask(SCHEMA, PERSON));
  });

  it('asks allow only for a document that could introspect', async () => {
    const allow = vi.fn(() => true);
    const ask = serve({ allow });
    await ask('{ todos }');
    expect(allow).not.toHaveBeenCalled();
    await ask(ONE_TYPE);
    expect(allow).toHaveBeenCalledOnce();
  });

  it('awaits an allow that is async', async () => {
    const ask = serve({ allow: async () => true });
    expect((await ask(ONE_TYPE)).data.__type.name).toBe('Query');
  });

  it('leaves __typename and ordinary queries to everyone', async () => {
    const ask = serve();
    expect((await ask('{ __typename todos }')).data).toEqual({ __typename: 'Query', todos: 'x' });
  });

  it('gives no hint to a request not let in, keeping where the error points', async () => {
    const ask = serve();
    // allow is asked only for a document that could introspect, so a person's typo is not let in either.
    for (const who of [undefined, PERSON]) {
      const body = await ask('{ todoz }', who);
      expect(body.errors[0].message).toBe('Cannot query field "todoz" on type "Query".');
      expect(body.errors[0].locations).toEqual([{ line: 1, column: 3 }]);
    }
  });

  it('gives no hint from a variable that does not coerce, keeping the rest of the message', async () => {
    const ask = serve();
    for (const who of [undefined, PERSON]) {
      for (const { query, variables, hinted } of MISTYPED) {
        const [error] = (await ask(query, who, variables)).errors;
        expect(error.message).toMatch(/^Variable "\$\w" /);
        expect(error.message).not.toMatch(/Did you mean/);
        expect(error.message).not.toMatch(hinted);
        expect(error.locations).toEqual([{ line: 1, column: expect.any(Number) }]);
      }
    }
  });

  it('keeps hints when suggestions is on', async () => {
    const ask = serve({ suggestions: true });
    expect((await ask('{ todoz }')).errors[0].message).toContain('Did you mean "todos"?');
    for (const { query, variables, hinted } of MISTYPED) {
      expect((await ask(query, undefined, variables)).errors[0].message).toMatch(hinted);
    }
  });
});
