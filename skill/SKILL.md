---
name: cubicecho-server-kit
description: How to build, update or review a cubicecho GraphQL server on @cubicecho/server-kit, the shared server code and the one set of versions — which kit entry does which job (/db prepareDatabase and connectionOptions, /columns id() moment() timestamps() singleton(), /auth authPreset signInPlugins setup gate device links throttle, /rate-limit createRateLimiter throttle without better-auth, API keys over Bearer with apiKeyOptions bearerApiKey bearerRefusal, /graphql ErrorCode errors parseOrThrow refuseField useOperationLimits useIntrospectionGate graphqlLogger, /http stopOnSignals with its cutOff step checkHealth createStaticHandler mountAuthRedirects HttpStatus openAiErrorBody createOriginMiddleware createHostMiddleware, /lock holdPostgresLock, /log Logger consoleLogger fromPino serializeError, /mcp toolOptions contextFromRequest McpQuestions McpCalls refuseJsonRpc isDiscoverRequest createDiscoverGate, /auth-mode parseAuthMode checkAuthMode authModeGuards ownerWhenKeyless createPairingWindow with the secure trusted off auth modes, /names nameSchema, /discovery discoveryNames graphqlEndpoint createLanAdvertiser, /testing checkSchemaConventions checkPostgresVersion checkMcpBudget), how an app wires each one into createApp and index.ts, UUIDv7 ids on Postgres 18, better-auth with OIDC sign-in and provider pairing by Dynamic Client Registration, the defaults groups the kit owns, and moving an existing server onto the kit. Load it whenever you touch a cubicecho backend's boot, database, auth, SSO, errors, limits, MCP door or tests, or the kit itself.
---

# cubicecho server kit

Every cubicecho GraphQL server is built on `@cubicecho/server-kit`. The kit is functions the server calls, not a framework: the server keeps its own `createApp`, schema, auth instance and boot order, and calls the kit for everything two servers would otherwise both write. This skill is how a server uses it.

**Load these first**, from the same skills server:

- `cubicecho_typescript` and `coding-standards`: the TypeScript, tooling and readability rules. This skill repeats neither.
- `cubicecho-backend`: what a server is built of that the kit has no part in — the app and service archetypes and their folders, the drizzle-graphql schema and its hooks, Drizzle conventions, realtime, casl permissions, Docker, CI and release, and the PGlite test harness. It is on the skills server as `cubicecho-backend` (`cubicecho/skills/backend/` on the NAS for now). When this skill says "the `cubicecho-backend` skill's X.md", that is where to look.

The kit's API reference ships in the package: `node_modules/@cubicecho/server-kit/llms.txt` and `_agents/docs/`. This skill says how the pieces are wired into a server and why; the reference says what each function takes.

## Which file for which job

| Task | Entry | Load |
|---|---|---|
| `index.ts` and `createApp`: boot order, `prepareDatabase`, `/healthz`, the static handler, the body cap, the Yoga handler, shutdown and its `cutOff` step | `/db`, `/http`, `/graphql` | [boot.md](boot.md) |
| One process per database: `holdPostgresLock`, for a server that keeps what it serves in memory | `/lock` | [boot.md](boot.md), "One process per database" |
| One logger for every kit line: `Logger`, `consoleLogger`, `fromPino`, levels and fields | `/log` | [boot.md](boot.md), "Logging" |
| Tables: `id()`, `moment()`, `timestamps()`, `singleton()`, which rows get an id, the better-auth tables, `connectionOptions`, Postgres 18 | `/columns`, `/db` | [database.md](database.md) |
| Sign-in: `authPreset`, `signInPlugins`, sessions, setting up a new instance, device links and recovery, better-auth served as GraphQL, the throttle, API keys over `Authorization: Bearer` with a prefix per server (`apiKeyOptions`, `bearerApiKey`, `bearerRefusal`), the auth secret | `/auth` | [auth.md](auth.md) |
| Auth modes `secure`, `trusted` and `off`, read from `<APP>_AUTH_MODE`: `parseAuthMode`, `checkAuthMode`, `authModeGuards`, `ownerWhenKeyless`, `createMcpGate`, the pairing window `createPairingWindow`, and moving off `SECURE_LOCAL_NET` | `/auth-mode`, `/mcp` | [auth-modes.md](auth-modes.md) |
| OIDC sign-in and pairing a provider from a setup URL, who may pair, `mountAuthRedirects` | `/auth`, `/http` | [sso.md](sso.md), after auth.md |
| Errors a client reads, `ErrorCode`, masking and the logger, zod with `parseOrThrow`, page size, depth and cost, who may introspect | `/graphql` | [graphql.md](graphql.md) |
| The `/mcp` door: `toolOptions`, `contextFromRequest`, `MCP_DEFAULTS`, budgets; a hand-written door on `@cubicecho/mcp-host`, and its 2025-era questions and cancels: `McpQuestions`, `McpCalls`, `refuseJsonRpc`, and `isDiscoverRequest` past a key check; the 401's `WWW-Authenticate` and RFC 9728 protected-resource metadata (`mountProtectedResourceMetadata`) | `/mcp`, `/http` | [mcp.md](mcp.md) |
| Limiting a route that takes no key, in a server with or without accounts: `createRateLimiter`, `throttle` from `/rate-limit`, which loads no auth package | `/rate-limit` | [auth.md](auth.md), "Rate limiting sign-in" |
| A name others type: `nameSchema`, `NAME_DEFAULTS` | `/names` | [graphql.md](graphql.md), "Validation with zod 4" |
| A door that speaks OpenAI's API: `openAiErrorBody`, `ModelFailure` | `/http` | [boot.md](boot.md) |
| Guarding a door against DNS rebinding: `createOriginMiddleware`, `createHostMiddleware`, the server's own names | `/http` | [boot.md](boot.md), "DNS-rebinding guards" |
| Being found: the GraphQL services document, `_graphql._tcp` and `_mcp._tcp`, `server/discover` without a key only in `trusted` while announcing, the server's switch | `/discovery`, `/mcp` | [discovery.md](discovery.md) |
| A limit, timeout, size or lifetime: the kit's `<CONCEPT>_DEFAULTS` groups and the server's own | all | [defaults.md](defaults.md) |
| The tests the kit registers, and the tests that hold what a server wires | `/testing` | [testing.md](testing.md) |
| Putting an existing server on the kit, upgrading the kit, or changing the kit | — | [adopting.md](adopting.md) |

A new server needs the `cubicecho-backend` skill's archetype file, then boot, database, auth, sso, graphql, defaults and testing here.

## Versions

One set for every server. The kit has the singletons as peers, so npm refuses a server outside these ranges. What only one entry needs is an optional peer that the server installs itself: `postgres` for `/db`; `better-auth`, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing` for `/auth`; `@cubicecho/graphql-mcp` for `/mcp`, and `@cubicecho/mcp-host` for a hand-written door and its stateless-door helpers, and for the testing entry's era helpers, with `@modelcontextprotocol/client` beside it; `zod` for `/names` and `/auth-mode`; `@cubicecho/discovery-core` for `/discovery`, with `@cubicecho/graphql-mdns-discovery` to serve the services document or announce GraphQL, `@cubicecho/mcp-discovery` to announce an MCP door, `@cubicecho/provider-discovery` to announce a `/v1`; `bonjour-service` to announce.

| Package | Version |
|---|---|
| `@cubicecho/server-kit` | ^0.33 |
| Node | 26 |
| Postgres | 18 or later |
| `@electric-sql/pglite` (tests) | ^0.5 |
| `drizzle-orm`, `drizzle-kit` | `1.0.0-rc.5`, exact |
| `@vantreeseba/drizzle-graphql` | ^19 |
| `postgres` | ^4 or ^3.4 (^3.4 ends the process when a connection drops mid-transaction, so take ^4) |
| `graphql` | ^16 or ^17 (take ^16 for now: graphql-casl runs on graphql-middleware, whose peer range stops at 16, and 17 brings a server nothing it uses. An app that moves to ^17 adds `"overrides": { "graphql-middleware": { "graphql": "$graphql" } }` to package.json) |
| `graphql-yoga` | ^6 |
| `express` | ^5 |
| `better-auth`, `@better-auth/sso`, `@better-auth/api-key` | >=1.7.28 <1.8.0 (they move together, one minor at a time) |
| `@cubicecho/better-auth-oidc-pairing` | ^1.2.1 |
| `@cubicecho/graphql-better-auth` | ^1.1 |
| `@vantreeseba/graphql-casl` | ^1.12 |
| `@cubicecho/graphql-mcp` (with `/mcp`) | ^4.1 |
| `@cubicecho/mcp-host` (with `/mcp`; a hand-written door, `McpQuestions`, `McpCalls`; the testing entry's era helpers) | ^1.4 |
| `@modelcontextprotocol/client` (the testing entry's era helpers, which mcp-host's testing entry loads) | ^2.4 |
| `@cubicecho/mcp-discovery` (to announce an MCP door) | ^0.10 |
| `@cubicecho/provider-discovery` (to announce an OpenAI-compatible `/v1`) | ^0.1 |
| `@cubicecho/graphql-mdns-discovery` (to serve the services document or announce GraphQL) | ^1.2 |
| `@cubicecho/discovery-core` (with `/discovery`, for the instance name; every discovery library uses it too) | ^1.8, one copy |
| `bonjour-service` (to announce or look) | ^1.4 |
| `zod` | ^4.6.5 (with `/names` and `/auth-mode`, a peer from it) |
| `nodemailer` (an optional dependency) | ^10 |
| `vitest` | ^5 |
| `typescript` | 7 |

- **A version changes here and in the kit's peers in one commit (`docs:check` holds the two equal), then in each server.** A server doesn't move a singleton on its own, and never installs with `--legacy-peer-deps`, which drops packages better-auth needs.
- **Adopting any part of the kit means the whole set.** See adopting.md.
- PGlite 0.6 is out and has not been tried. Don't move to it in passing.

## What the kit holds a server to

Each rule is stated once here; the file it names has the detail and the code.

- **Code two servers need is in the kit, and a server never copies it.** Where a server needs the kit to do more, change the kit (adopting.md, "Changing the kit"). Something only one server needs stays in that server.
- **Boot prepares Postgres before it migrates.** `prepareDatabase` waits with capped backoff, creates a missing database, and refuses a server older than 18 or missing an extension, before anything is changed. A `DatabaseBootError` is printed as a sentence; anything else keeps its stack. See boot.md.
- **Build the app, don't run it.** `createApp(deps)` returns the Express app with no listen and no side effects. index.ts is boot only, and ends in `stopOnSignals(server, { after: closeDatabase })`, with `cutOff` ending any SSE streams. See boot.md.
- **A server that keeps state in memory holds the database lock.** It takes `holdPostgresLock` before migrating, and stops at once when the lock is lost. See boot.md.
- **Every entity has a UUIDv7 `id()`**, from Postgres's `uuidv7()`. A join table and derived data go without. A secret is never an id. `checkSchemaConventions` holds it. See database.md.
- **People sign in with a link or a provider, never a password**, through `authPreset` and `signInPlugins`, with sessions in Postgres. better-auth's endpoints are served as GraphQL; its REST routes are not mounted. See auth.md.
- **A new instance is set up in the app, with a code**: `SETUP_CODE`, or one the server makes up and logs once; `OPEN_SETUP=true` opts out for 15 minutes after a start. Every server also has device links and a recovery command. No link is ever logged. See auth.md.
- **Sign-in is throttled by the kit.** Every sign-in operation calls `throttle(ctx, flow, email?)` first. `ctx.ip` is only right when `TRUST_PROXY` is. See auth.md.
- **OIDC sign-in, with pairing from the app, is on by default.** Leaving it out is `oidc: false` with a reason. See sso.md.
- **Codes everywhere.** A failure a client reads is a coded `GraphQLError` from the kit's helpers, a member of `ErrorCode`; everything else is masked by Yoga and logged by `graphqlLogger`. Rows the caller doesn't own are `NOT_FOUND`, never `FORBIDDEN`; a field a permission denies is `FORBIDDEN` through `refuseField`. Caught values are read with `errorMessage(error)`. See graphql.md.
- **Every query is bounded**: `limits` and `complexity: true` in buildSchema, `useOperationLimits()` on every Yoga, and the `HTTP_DEFAULTS.bodyLimit` cap on `/graphql` and `/mcp`. See graphql.md and boot.md.
- **Only who `allow` lets in introspects in production**: `useIntrospectionGate` on every Yoga, a person or nobody, never an app's key. See graphql.md.
- **Every server can be found, and announces only when it is told to.** It serves its GraphQL services document, named by `discoveryNames` (unless it is announced only as a provider, with `graphqlPath: null`), and its MCP door answers `server/discover` without a key only in the `trusted` auth mode while it announces ([auth-modes.md](auth-modes.md)); in `secure` that needs a key too. `createLanAdvertiser` announces on the server's own switch, off unless turned on. See discovery.md.
- **Tunables live in `defaults.ts`.** A group the kit owns is overridden where the thing is built, never copied. See defaults.md.
- **A server runs in one auth mode, `secure` unless its own `<APP>_AUTH_MODE` says `trusted` or `off`.** An unknown value refuses to boot, and `off` refuses a public bind. See [auth-modes.md](auth-modes.md).
- **`/healthz` is `{ ok, version }`** (and `authMode` when the server passes it), 503 when Postgres doesn't answer, and never says why. See boot.md.
- **The kit's checks run in every server's tests**: `checkSchemaConventions`, `checkPostgresVersion`, and `checkMcpBudget` where there is `/mcp`. See testing.md.

## Before you finish

The TS skill's `npm run check && npm test`. A schema change also needs `npm run db:generate` and the migration committed. A change to the kit itself also needs its page in `_agents/docs/` and the file here that uses it.
