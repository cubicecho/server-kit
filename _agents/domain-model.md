# Domain model

What `@cubicecho/server-kit` is made of: its concepts, who may change them, and what always holds. This file lives at `_agents/domain-model.md` and describes the code **as it is on this branch**. Use these terms, and only these, in code, tests, docs and reviews.

## Purpose

Shared code for cubicecho GraphQL servers, so a fix is made once. Goals, users and non-goals are in [vision.md](vision.md); where the code is, in [map.md](map.md).

## Flow

```
boot:     parseAuthMode → checkAuthMode → prepareDatabase → (holdPostgresLock) → migrate → createApp → listen → advertiser.sync()
request:  guards (host, origin, network) → context (credential or owner) → limits → resolver → coded error or masked
stop:     signal → before (advertiser.close) → drain (cutOff streams) → after (close the database) → exit
```

- **Boot** makes the database ready before anything changes it, then the app builds itself and listens.
- **A request** is refused by a guard, read as a caller (or as the owner in `off`), bounded, and answered; a failure a client reads is coded, anything else is masked and logged.
- **Stopping** withdraws the announcements first, lets in-flight requests finish, and ends streams that would hold the drain.
- Dependencies point inward: every entry may use `src/log/`, `src/settings.ts` and `src/consts.ts`; `auth-mode/mode.ts` is shared by `/mcp`, `/http` and `/discovery` without zod. No entry imports another entry's optional peers.

## Actors

| Actor | Is | Reaches the kit through | May change |
|---|---|---|---|
| The app (a server) | A cubicecho GraphQL server built on the kit | Calling the kit's functions, with its own clients, settings and `Logger` | Every setting, through a defaults group's overrides; where every value and log line comes from |
| The operator | The person running the server | Environment the app reads: `<APP>_AUTH_MODE`, `SETUP_CODE`, `OPEN_SETUP`, the database URL | The auth mode, how a new instance is set up, which database |
| The owner (admin) | The instance's first account | Signing in, or any keyless call in `off` | Everything in the instance, pairing a provider once one is paired |
| A caller | A person, agent or app calling GraphQL, `/mcp` or `/v1` | A credential: a session cookie, or `Authorization: Bearer <prefix>…` | What the app lets them; never past a limit or a guard |
| A LAN neighbour | Anyone on the local network | mDNS, the services document, a keyless `server/discover` (only `trusted`, while announcing), the pairing window (only `trusted`) | Nothing, except pairing a provider while the pairing window admits them |

## Lifecycles

### Database boot (`prepareDatabase`)

```
waiting --answers--> checking --right major and extensions--> ready to migrate
waiting --database missing--> check the server, then create --> waiting
waiting --still unreachable after the capped backoff--> DatabaseBootError
checking --too old, or an extension missing--> DatabaseBootError (nothing changed)
```

### Instance setup (`createSetupGate`, `claimInstance`)

```
no account --claimInstance with the setup code, or within the open-setup window--> set up
no account --first sign-in through a paired OIDC provider--> set up
```

The code is `SETUP_CODE`, or one the server makes up and logs once. `OPEN_SETUP` lets anyone claim without a code for `SETUP_DEFAULTS.openMinutes` (15) after start. Before setup, no sign-in link is emailed, and no account is made any other way. The claim is held as a row, so two callers, or two processes, can't both make the first account.

### Pairing window (`createPairingWindow`, `trusted` only)

```
open (boot) --first pairing, first account, or openMinutes (10) pass--> shut, for good
```

While open it admits one caller at a time, from a loopback or private address, to pair an OIDC provider without the owner. Outside `trusted` it is never open.

### An announcement (`createLanAdvertiser`, per service type)

```
off --sync() with the switch on and the type served--> announced --sync() with it off--> off
off --sync(), start failed--> off (warned; the next sync() tries again)
any --close()--> closed, for good
```

### The database lock (`holdPostgresLock`)

```
taking --free--> held --connection lost--> lost (onLost, which should stop the process)
taking --held by another after waitMs--> DatabaseLockError DATABASE_IN_USE
held --the returned release--> released
```

### Shutdown (`stopOnSignals`)

```
serving --SIGTERM/SIGINT--> stopping: before ∥ drain (cutOff) → after --> exit (1 if a step failed)
stopping --second signal--> exit at once
```

## Invariants

| Invariant | Enforced by |
|---|---|
| Nothing is changed on a database server before it has been checked | `prepareDatabase` (the create path checks the server first) |
| A boot failure an operator can fix is a sentence that says how, and never holds a credential | `DatabaseBootError`, `AuthModeError`, `DatabaseLockError`; the tests in `src/db/` |
| Every entity's id is a database-made UUIDv7 | `id()`; `checkSchemaConventions` in each server's tests |
| A server runs in exactly one auth mode, `secure` unless told; an unknown value refuses to boot | `parseAuthMode` |
| `off` never serves a public address | `checkAuthMode` at boot, `authModeGuards` per request |
| In `off`, a call with a credential is judged by it; only a keyless call is the owner | `ownerWhenKeyless`, `hasCredential` (only the app's own session cookie counts) |
| A keyless `server/discover` is answered only in `trusted` while announcing (always in `off`) | `createMcpGate` |
| Every operation is bounded in depth, aliases, tokens and cost | `useOperationLimits`, `assertWithinLimits` |
| A failure a client reads is coded with an `ErrorCode`; anything else is masked | the error helpers in `/graphql`, Yoga's masking, `graphqlLogger` |
| A caller not let in learns nothing of the schema, not even from hints | `useIntrospectionGate` |
| API keys are read only from `Authorization: Bearer`, with the server's own prefix | `bearerApiKey`, `apiKeyOptions` |
| A logged error carries no value it held | `serializeError`, the only way an error reaches `fields.error` |
| A defaults group is merged so an explicit `undefined` keeps the default | `withDefaults` |
| An announcement names header names, never values | `createLanAdvertiser`, the discovery libraries' TXT builders |
| Nothing is announced after `close()` | `createLanAdvertiser` |
| One process uses a database that a server keeps in memory | `holdPostgresLock` |
| An entry loads without the optional peers of other entries | the entries' imports (an optional peer used only sometimes is imported on first use); `src/mcp/without-graphql-mcp.test.ts`, `src/testing/optional-peers.test.ts` |
| The skill's Versions table matches the peer ranges | `scripts/check-skill-files.mjs` in `docs:check` |

## Glossary

### The kit and a server

- **Server (app):** a cubicecho GraphQL backend built on the kit. It owns its `createApp`, schema, auth instance and boot order. Owner: the server's own repo.
- **Entry:** one part of the kit a server imports, such as `@cubicecho/server-kit/db`. Owner: `src/<folder>/index.ts`, `exports` in `package.json`.
- **Optional peer:** a package an entry needs that the server installs itself, and only if it uses that entry (or that feature). Owner: `peerDependenciesMeta`.
- **Versions (the Versions table):** the one set of versions every server runs. Owner: `skill/SKILL.md`, held to `peerDependencies` by `docs:check`.
- **Defaults group:** a named, frozen set of tunables the kit owns (`OPERATION_LIMIT_DEFAULTS`, `SETUP_DEFAULTS`, …), which a server overrides where it builds the thing, never copies. Owner: each folder's `defaults.ts`; merged by `withDefaults` in `src/settings.ts`. Its type is `<Concept>Settings`.
- **Logger:** where every kit line goes: `info`, `warn` and `error`, each with a message and fields. Owner: `src/log/logger.ts`; `consoleLogger` by default, `fromPino` for pino.

### Boot and stop

- **Prepare (the database):** wait for Postgres, create the database if it is missing, check its major and extensions. Owner: `prepareDatabase` in `src/db/prepare.ts`.
- **Boot error:** a failure the operator can fix, as one sentence with the fix. Owner: `DatabaseBootError`; also `AuthModeError` and `DatabaseLockError`.
- **Database lock:** the advisory lock that makes one process the only user of a database. Owner: `holdPostgresLock` in `src/lock/hold.ts`.
- **Health:** `/healthz`'s `{ ok, version }`, 503 when Postgres does not answer, never saying why. Owner: `checkHealth` in `src/http/health.ts`.
- **Drain:** stop accepting, let in-flight requests finish, close each idle connection. **cutOff** is the step that ends long-lived streams (SSE) so they don't hold it. Owner: `drain`, `stopOnSignals` in `src/http/shutdown.ts`.

### Who may call

- **Auth mode:** how much a server asks of a caller: **secure** (a credential for every call), **trusted** (still a credential, but plain http is fine, `server/discover` is keyless while announcing, and the pairing window opens), **off** (a keyless call acts as the owner; loopback and private networks only). Owner: `AuthMode` in `src/auth-mode/mode.ts`; read from `<APP>_AUTH_MODE` by `parseAuthMode`.
- **Credential:** an `Authorization` header or the app's own better-auth session cookie, valid or not. Owner: `hasCredential`.
- **Owner context:** what a keyless call in `off` acts as. Owner: `ownerWhenKeyless`.
- **API key:** a key a caller sends as `Authorization: Bearer <prefix>…`, where the prefix is the server's own (`notes_`). Owner: `src/auth/api-keys.ts`.
- **Setup (claim):** making a new instance's first account, with the setup code or in the open-setup window. Owner: `createSetupGate`, `claimInstance` in `src/auth/setup.ts`; `SetupRefusal` says why one was refused.
- **Pairing:** connecting an OIDC provider to the server so people sign in through it. In `trusted`, the **pairing window** lets a LAN caller pair the first one without the owner. Owner: `createPairingWindow`; the pairing itself is `@cubicecho/better-auth-oidc-pairing`.
- **Throttle:** the per-flow limit on attempts, by address and by account: every sign-in step, and routes that take no key. Owner: `throttle`, `createRateLimiter` in `src/rate-limit/rate-limit.ts`, re-exported from `/auth`.
- **Guards:** middleware that refuse a request before it is read: a foreign `Host` or `Origin` (DNS rebinding), a public client address in `trusted` and `off`. Owner: `src/http/guards.ts`, `authModeGuards`.

### GraphQL

- **Coded error:** a `GraphQLError` whose `extensions.code` is an `ErrorCode`, the only kind a client reads. Owner: `src/graphql/errors.ts`.
- **Operation limits:** the bounds on one operation: depth, aliases, tokens, cost, page size. Owner: `useOperationLimits`, `assertWithinLimits`, `OPERATION_LIMIT_DEFAULTS`.
- **Introspection gate:** who may read the schema in production: whom `allow` lets in, a person or nobody, never an app's key. Owner: `useIntrospectionGate`.
- **Refuse (a field):** deny one field to a caller with `FORBIDDEN`, where rows they don't own are `NOT_FOUND`. Owner: `refuseField`.

### MCP

- **MCP door:** a server's `/mcp` endpoint, generated from its schema (graphql-mcp) or written by hand (mcp-host). Owner: `src/mcp/`.
- **server/discover:** the MCP request (2026-07-28) a client asks a door to learn what it is. Owner: mcp-host's `isKeylessDiscover`; the kit's `isDiscoverRequest`.
- **MCP gate:** the middleware in front of a door that applies the auth mode to every MCP request. Owner: `createMcpGate`; `createDiscoverGate` for a door with its own key check.
- **Budget:** the size limit on one tool's schema and on the whole tool list. Owner: `MCP_DEFAULTS`, `checkMcpBudget`.

### Discovery

- **Discovery names:** every name a server advertises under: the **instance name** (`Shop on nas`, one DNS label), its slug, service names and repository. Owner: `discoveryNames`.
- **Services document:** `/.well-known/graphql-services.json`, listing a server's GraphQL API. Owner: graphql-mdns-discovery; the kit's entry is `graphqlEndpoint`.
- **Announcement:** one mDNS service record on the LAN: `_graphql._tcp`, `_mcp._tcp` for an MCP door, `_llm._tcp` for a provider. Owner: `createLanAdvertiser`.
- **Switch:** the server's own setting that says whether it announces, read on every `sync()`. Owner: the server; passed as `isWanted`.
- **Provider (provider door):** an OpenAI-compatible endpoint, such as `/v1`, whose `GET <path>/models` lists **models** or **agents**. Owner: `ProviderDoor` in `src/discovery/advertiser.ts`.

### Tests

- **Kit checks:** the tests every server registers from `/testing`: schema conventions, one Postgres major everywhere, MCP budgets. Owner: `src/testing/index.ts`.

### Internals

- **SqlState:** the SQLSTATE codes the kit reads. Owner: `src/consts.ts`.
- **Postgres majors:** `MIN_POSTGRES_MAJOR` (the oldest a server runs on; raising it is a major release) and `TESTED_POSTGRES_MAJOR`. Owner: `src/consts.ts`.
- **typeAdvertiser:** one service type's advertiser inside `createLanAdvertiser`. Owner: `src/discovery/advertiser.ts`.

## Explain test

A **server** imports the **entries** it needs and installs their **optional peers**, at the **Versions** the skill names. At boot it reads its **auth mode**, checks it against where it listens, and **prepares** the database, which refuses with a **boot error** before changing anything; a server that keeps state in memory then takes the **database lock**. Each request passes the **guards**, is read as a caller with a **credential** (an **API key** or session) or, in `off`, as the **owner context**, and is held to the **operation limits**; what a client reads of a failure is a **coded error**, and the **introspection gate** decides who reads the schema. A new instance is **set up** by one **claim**, and in `trusted` the **pairing window** lets a LAN neighbour pair the first **provider** of sign-in. The **MCP door** sits behind the **MCP gate**, which answers a keyless **server/discover** only in `trusted` while the server announces. On its **switch**, the server makes **announcements** under its **discovery names**, and on a signal it withdraws them, **drains**, and stops. Every line goes through its **Logger**, and every tunable is a **defaults group** it may override.
