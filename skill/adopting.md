# Adopting, upgrading and changing the kit

How an existing server moves onto `@cubicecho/server-kit`, how a server takes a new kit release, and when the kit itself should change.

## Putting an existing server on the kit

**Adopting any part of the kit means the whole set of versions** (SKILL.md, "Versions"), because the kit's peers refuse anything else. So the upgrades are the first commits, each on its own:

1. **Drizzle rc.5 and drizzle-graphql 19**, if the server is behind. From rc.4 and drizzle-graphql 13 this is a PR of its own, and breaking for clients:
   - change every pin at once (root `overrides`, root dependency, the db and server packages), then run `npx drizzle-kit up` in `db/`. It rewrites the `snapshot.json` files, never `migration.sql`, and `db:generate` should then say "No schema changes".
   - `not()` is typed `SQL | undefined`: where a function must return `SQL`, write `not(x) ?? <fail-closed SQL>`, never a cast.
   - Date columns and their filters are the `Date` scalar, so a hand-written field that takes a day takes `Date` too; a bad day is refused as `DRIZZLE_INVALID_INPUT_VALUE`.
   - Scalars come from `@vantreeseba/drizzle-graphql`, not graphql-scalars (the `cubicecho-backend` skill's schema.md).
2. **Yoga 6.** It breaks a hand-written logger, which `graphqlLogger(log)` replaces (graphql.md).
3. **Vitest 5**, with Storybook 10.6.9 and `@vitest/browser-*` 5 beside it where the app has them.
4. **better-auth ^1.7.28**, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing`, all three even with `oidc: false`.

Check with `npm ls` that each has one copy. Never `--legacy-peer-deps`.

Then replace the server's own copies, one concern per commit, with only that concern changing:

| The server has its own | Replace with | Then |
|---|---|---|
| shutdown, health, static, OIDC redirect modules | `/http`: `stopOnSignals`, `checkHealth`, `createStaticHandler`, `mountAuthRedirects` | delete them (boot.md) |
| a hand-written Yoga logger, an `x-request-id` handler | `graphqlLogger(log)`, `REQUEST_ID` | |
| a log function or pino wrapper passed to each kit call | one `Logger` from `/log`, such as `fromPino(logger)` | boot.md, "Logging" |
| error helpers, an error-code list, `(error as Error).message` | `ErrorCode` and the helpers, `errorMessage` | graphql.md |
| a `fallbackError` written out for `applyPermissions` | `refuseField` | graphql.md |
| depth or cost plugins | `useOperationLimits()`, and `limits` with `complexity: true` in buildSchema | graphql.md |
| an introspection plugin, `NoSchemaIntrospectionCustomRule` | `useIntrospectionGate({ allow })` | graphql.md |
| `rate-limit.ts`, `throttle.ts` | `createRateLimiter`, `throttle`, from `/auth`, or `/rate-limit` in a server without accounts | auth.md |
| better-auth options written out | `authPreset`, `signInPlugins` | auth.md, then sso.md |
| a connection-retry loop, `ssl` logic | `prepareDatabase`, `connectionOptions` | boot.md, in the Postgres 18 release |
| hand-written id and timestamp columns | `id()`, `moment()`, `timestamps()` | database.md, in the Postgres 18 release |
| `contextFromRequest`-like code for `/mcp`, its own budgets | `contextFromRequest`, `toolOptions`, `checkMcpBudget` | mcp.md |
| `McpQuestions`, `refuse`, `isResponse` or a calls map for cancels in a hand-written `/mcp` | `McpQuestions`, `refuseJsonRpc`, `isJsonRpcResponse`, `McpCalls` | mcp.md |
| `nameSchema` or a name regex, `NAME_DEFAULTS` | `nameSchema` from `/names` | graphql.md |
| `HttpStatus` in `wire.ts`, `openAiErrorBody` and the common `ModelFailure` codes | `HttpStatus`, `openAiErrorBody`, `ModelFailure` from `/http`, spread into the server's own failures | defaults.md |
| `discovery/endpoints.ts` building names, a Server Card or AI Catalog served with `discoveryMiddleware`, `createAdvertiser` from mcp-discovery | `discoveryNames`, `graphqlEndpoint`, `createLanAdvertiser` with `mcpRequiredHeaders`; the card and catalog are deleted, as the door answers `server/discover` | discovery.md |
| copies of the kit's defaults groups | overrides where the thing is built | defaults.md |

**The Postgres 18 release goes last and is announced as breaking**: the move to 18, `prepareDatabase`, `id()` as the default, and the two schema tests together (database.md). `prepareDatabase` stops every instance still on 17, so it is never adopted before.

Where the server diverges from the rest of the standard (layout, tenancy, deploy), the order is in the `cubicecho-backend` skill's app.md, "Bringing an existing app up to standard".

`notes` and `eunomia` are not on the kit yet. Their servers are too far behind to adopt it piece by piece, so leave them unless the task is their rewrite.

## Taking a new kit release

- Read the kit's `CHANGELOG.md`. A minor before 1.0 may break; the entry says what to change.
- Bump `@cubicecho/server-kit` in every package that depends on it (in an app, the db and server workspaces), and any peer whose range moved, in one commit.
- Re-read the kit page (`node_modules/@cubicecho/server-kit/_agents/docs/`) of each entry the release touched, and this skill's file for it.

## Changing the kit

**Code two servers need is in the kit, and a server never copies it.** When a server needs the kit to do more, change the kit rather than wrapping it or copying it in. Something only one server needs stays in that server, and a setting every server overrides does not belong in the kit.

The kit's own rules are in its `AGENTS.md`. The ones a server author meets:

- One entry per folder, and an entry imports only its own peers, so a server that skips `/mcp` never installs graphql-mcp.
- No `process.env`, no `process.exit` but in `stopOnSignals`, and no logging but through a `log` parameter, a `Logger`: the server decides all three.
- A failure an operator can fix is a `DatabaseBootError` whose message says how, and never holds a credential.
- A new dependency or peer, a change to a peer range, or a higher `MIN_POSTGRES_MAJOR` is asked about first.
- An API change updates its page in `_agents/docs/` and the file of this skill that uses it.
