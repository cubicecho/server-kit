# Tests the kit asks for

The checks `/testing` registers, and the tests every server has for what it wired from the kit. The harness they run in (PGlite per file, `createClient`, injecting instead of mocking) is the `cubicecho-backend` skill's testing.md.

**Contents:** [Schema conventions](#dbschema-conventionstestts-every-server) · [Postgres version](#dbpostgres-versiontestts-every-server) ·
[MCP budget](#the-mcp-budget-every-server-with-mcp) · [The MCP door on both eras](#the-mcp-door-on-both-eras-every-server-with-mcp) ·
[The sign-in throttle](#the-sign-in-throttle) · [The real app over HTTP](#httpapptestts-the-real-app-over-http)

`@cubicecho/server-kit/testing` imports Vitest, a dev dependency, and loads PGlite only when `checkPostgresVersion`'s test runs, and mcp-host only when an era helper runs, so a server that calls neither need not install them. Import it from tests only.

## db/schema-conventions.test.ts (every server)

```ts
import * as dbSchema from '@cubicecho/<app>-db/schema';
import { checkSchemaConventions } from '@cubicecho/server-kit/testing';

checkSchemaConventions(dbSchema, {
  derived: { change_log: 'Triggers write it from the other tables.' },
});
```

- One test per table: ids, join tables, time zones and foreign-key indexes (database.md). It reads the Drizzle tables, so it needs no database.
- `derived` and `legacyIds` excuse a table from the id rule, by SQL name (`legacy.users` for a table in `pgSchema('legacy')`), with the reason as a sentence. An exception nothing needs fails. A `derived` table meets the three conditions in database.md; `legacyIds` is for a text id from before ids were UUIDv7, never a new table.
- Whether a row with an id should have been a join, or the other way round, is for review.
- A server still on Postgres 17 adds it in the release that moves it to 18. Until then, `schemaProblems` lists what will be needed.

## db/postgres-version.test.ts (every server)

The Postgres major is written in both compose files, in CI and in the PGlite package, and nothing else compares them. Tests on 18 would pass a migration that 17 in production refuses at boot.

```ts
import { resolve } from 'node:path';
import { checkPostgresVersion } from '@cubicecho/server-kit/testing';

checkPostgresVersion({ root: resolve(import.meta.dirname, '../../../..') });
```

- **Compose and CI are one major, 18 or later. PGlite may be ahead, with a warning, and never behind.** A new major can arrive in PGlite first without turning every repo red.
- It fails when CI has no Postgres job at all: the job is required (the `cubicecho-backend` skill's deploy.md).
- The root is four levels up in an app (`server/src/__tests__/db/`); two in a service (`tests/db/`).
- `deployed` and `development` name compose files that are called something else; a missing one fails the test and says which option to set. A service with no development compose file passes `development: false`. `testedMajor` goes with the one passed to `prepareDatabase`.
- CI is every `.yml` or `.yaml` file directly in `.github/workflows`; anything else there is ignored.
- A program that is only a local bin has no compose file or deployed major, so it has no version test.

## The MCP budget (every server with /mcp)

```ts
checkMcpBudget(async () => (await client.listTools()).tools);
```

List through a real MCP client connected to the real app, as an agent would. It holds one tool to `MCP_DEFAULTS.maxToolSchemaChars` and the listing to `maxToolListChars` (mcp.md).

## The MCP door on both eras (every server with /mcp)

An app tests its own `/mcp` route against both protocol eras: a refusal envelope that only a 2026-era client parses passes the modern-era tests and breaks legacy clients in the field.

```ts
import { bothEras } from '@cubicecho/server-kit/testing';

describe.each(await bothEras())('the endpoint on the $era era', ([era, connect]) => {
  it('refuses a bad key with the same envelope', async () => {
    const client = await connect(handler, { headers: { authorization: `Bearer ${PREFIX}bad` } });
    // …
  });
});
```

- `bothEras()` wraps mcp-host's `BOTH_ERAS`, which stays the source, and loads `@cubicecho/mcp-host` ^1.4 with `@modelcontextprotocol/client` on first use; a server that calls no era helper installs neither. `connectModern`, and its deprecated old name `connectLatest`, connect one era in-process, no port opened.
- `checkMcpBudget` takes either client's `listTools()`.

## The sign-in throttle

The limiter's own window is the kit's to test. A server tests that each throttled operation calls it, with a small budget and a clock the test owns, so a change to `RATE_LIMIT_DEFAULTS` doesn't break it:

```ts
const SIGN_IN = `mutation($email: String!) { signInMagicLink(email: $email) { status } }`;

beforeEach(async () => {
  await resetTestDb(db);
  // No link is sent before there is an account.
  await createUser(db, 'owner@example.com');
  const clock = Date.parse('2026-01-01T00:00:00Z');
  limiter = createRateLimiter({ maxAttempts: 2, windowMinutes: 1 }, () => clock);
});

it('refuses the attempt past the budget', async () => {
  const anonymous = createClient(db, null, { limiter });
  const variables = { email: 'alice@example.com' };
  await anonymous.expectOk(SIGN_IN, variables);
  await anonymous.expectOk(SIGN_IN, variables);
  const [refusal] = (await anonymous.run(SIGN_IN, variables)).errors ?? [];
  expect(refusal?.extensions).toMatchObject({ code: ErrorCode.TooManyRequests, retryAfter: SECONDS_PER_MINUTE });
});

it('counts by account across addresses', async () => {
  // Three addresses, so no address key fills. One account in three casings, so its key does.
  const from = (ip: string) => createClient(db, null, { limiter, ip });
  await from('198.51.100.1').expectOk(SIGN_IN, { email: 'alice@example.com' });
  await from('198.51.100.2').expectOk(SIGN_IN, { email: ' Alice@Example.com' });
  const { code } = await from('198.51.100.3').expectError(SIGN_IN, { email: 'ALICE@example.com' });
  expect(code).toBe(ErrorCode.TooManyRequests);
});
```

A refusal is asserted by its `code` and `retryAfter`, never by matching the message. The rest of what an auth test holds is auth.md, "Tests that hold the decisions", and sso.md, "Testing".

## http/app.test.ts: the real app over HTTP

`createApp` has no side effects, so the test builds the app production runs, against PGlite, and talks to it over a socket. This catches what in-process `graphql()` can't: routing order, masking, the operation limits, the body cap, headers, `/healthz`, SSE and the OIDC redirects.

```ts
const { maxDepth, maxPageSize } = OPERATION_LIMIT_DEFAULTS;
/** Past `HTTP_DEFAULTS.bodyLimit`, which is 1 MB. */
const OVERSIZED_PADDING_BYTES = 1_100_000;

beforeAll(async () => {
  db = await createTestDb();
  server = createApp({ db, auth: createTestAuth(db).auth }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${portOf(server)}`;
});

it('reports healthy with a live database', async () => {
  const response = await fetch(`${base}/healthz`);
  expect(response.status).toBe(HttpStatus.Ok);
  expect(await response.json()).toMatchObject({ ok: true });
});

it('refuses a query deeper than maxDepth before running it', async () => {
  const nest = (levels: number): string => (levels === 0 ? 'id' : `todos { project { ${nest(levels - 1)} } }`);
  const body = await (await post({ query: `{ projects { ${nest(maxDepth)} } }` })).json();
  expect(body.errors[0].extensions.code).toBe(ErrorCode.QueryTooComplex);
  expect(body.data).toBeUndefined();
});

it('refuses a query whose cost is over maxCost', async () => {
  const body = await (await post({ query: `{ projects(limit: ${maxPageSize}) { todos(limit: ${maxPageSize}) { id } } }` })).json();
  expect(body.errors[0].extensions.code).toBe(ErrorCode.QueryTooComplex);
});

it('rejects a body over the body limit with 413', async () => {
  const response = await post({ query: '{ __typename }', variables: { pad: 'x'.repeat(OVERSIZED_PADDING_BYTES) } });
  expect(response.status).toBe(HttpStatus.PayloadTooLarge);
});
```

- The depth and cost tests are unauthenticated on purpose: both bounds run before any resolver, so they must refuse a caller who couldn't read the data anyway.
- `bodyLimit` is a string express parses (`'1mb'`), so the 413 test can't compute from it; `OVERSIZED_PADDING_BYTES` names which limit it is past.
- One test per server that a list past `maxPageSize` answers `DRIZZLE_LIMIT_EXCEEDED` proves `limits` is configured.
- A service repeats the 413 test against `/mcp`.
- A server with `useIntrospectionGate` stubs `NODE_ENV=production` for one file and asks `getIntrospectionQuery()` and a `__type` query as nobody, an app's key and whoever `allow` lets in. It also asks as nobody straight after a person, which proves Yoga's validation cache doesn't hand the person's answer on, and checks that a typo, and a variable that doesn't coerce, get no `Did you mean`.
- The masked-error line can be observed with `vi.spyOn(console, 'error')`: assert it holds the original message and **not** the variables sent.
