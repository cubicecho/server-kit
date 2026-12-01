# AGENTS.md — server-kit

The server code cubicecho GraphQL backends share, published as `@cubicecho/server-kit`. The standard it implements is the `cubicecho_backend` skill.

## Commands

- `npm run check`: Biome with fixes, then `tsc`
- `npm test`: Vitest. `TEST_POSTGRES_URL` and `TEST_OLD_POSTGRES_URL` add the runs on real servers, 18 and 17
- `npm run build`, then `npm run llms` and `npm run docs:check`

## Layout

- `src/auth/`: the better-auth options and plugins servers share. Needs the optional peers `better-auth`, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing`
- `src/columns/`: Drizzle columns that keep to the table conventions
- `src/db/`: making a database ready at boot. Needs the optional peer `postgres`
- `src/graphql/`: limits, coded errors, validation and logging for Yoga
- `src/http/`: shutdown, health, the built app and the OIDC redirects
- `src/lock/`: making one process the only one that uses a database. Needs no peer: the app makes the connection
- `src/mcp/`: the options and the caller an MCP door over a generated schema shares. Needs the optional peer `@cubicecho/graphql-mcp`
- `src/testing/`: checks an app's tests call. Only `index.ts` imports Vitest
- `src/consts.ts`: the Postgres majors
- `_agents/docs/`: the pages that ship

## Rules

**Always**
- One entry point per folder, in `exports`. An entry imports only its own peers.
- No `process.env`, no `process.exit` (`stopOnSignals` is the one exception: exiting is what it is for), and no logging but through a `log` parameter. The app decides all three.
- A failure an operator can fix is a `DatabaseBootError` whose message says how. It never holds a credential.
- Nothing is changed on a server before it has been checked.
- An API change updates its page in `_agents/docs/`.

**Ask first**: a new dependency or peer, a change to a peer range, a higher `MIN_POSTGRES_MAJOR` (a major release).

**Never**: own an app's `createApp`, schema or auth instance. A setting every app overrides does not belong here.
