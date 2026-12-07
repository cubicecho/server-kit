# AGENTS.md — server-kit

The server code cubicecho GraphQL backends share, published as `@cubicecho/server-kit`. How a server uses it is the `cubicecho-server-kit` skill, which lives here in `skill/` and ships in the package.

## Commands

- `npm run check`: Biome with fixes, then `tsc`
- `npm test`: Vitest. `TEST_POSTGRES_URL` and `TEST_OLD_POSTGRES_URL` add the runs on real servers, 18 and 17
- `npm run build`, then `npm run llms` and `npm run docs:check`

## Layout

- `src/auth/`: the better-auth options and plugins servers share. Needs the optional peers `better-auth`, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing`
- `src/auth-mode/`: the `secure`, `trusted` and `off` auth modes: parsing the app's `<APP>_AUTH_MODE` value, the boot check, the network guards, the owner context for `off` and the pairing window for `trusted`. Needs the optional peer `zod`; `mode.ts` names the modes without it, for the other entries
- `src/columns/`: Drizzle columns that keep to the table conventions
- `src/db/`: making a database ready at boot. Needs the optional peer `postgres`
- `src/discovery/`: the names a server advertises under, its GraphQL services entry and its LAN announcements. Needs the optional peers `@cubicecho/graphql-mdns-discovery` and `@cubicecho/discovery-core` (the instance name), and `@cubicecho/mcp-discovery` only to announce an MCP door
- `src/graphql/`: limits, coded errors, validation and logging for Yoga
- `src/http/`: shutdown, health, the built app, the OIDC redirects, the RFC 9728 protected-resource metadata and its 401 challenge, `HttpStatus` and OpenAI's error envelope
- `src/lock/`: making one process the only one that uses a database. Needs no peer: the app makes the connection
- `src/log/`: `Logger`, the one type every entry that logs takes as `log`, with `consoleLogger`, its default, `fromPino`, and `serializeError`, the one place an error is stripped of values. Needs no peer: pino is matched by shape
- `src/mcp/`: the options and the caller an MCP door over a generated schema shares. Serves the optional peer `@cubicecho/graphql-mcp` but imports only its types, so loading the entry never requires it. Its mcp-host re-exports, and the questions, calls, JSON-RPC refusals and `server/discover` check for a stateless door, and the `server/discover` gate for the auth modes, need the optional peer `@cubicecho/mcp-host`. No non-test file here imports `@modelcontextprotocol/*`
- `src/names/`: the name rule, as a zod schema. Needs the optional peer `zod`
- `src/testing/`: checks an app's tests call. Only `index.ts` imports Vitest
- `src/consts.ts`: the Postgres majors, the SQLSTATE codes the kit reads (`SqlState`) and unit conversions. Internal but the majors
- `src/settings.ts`: `withDefaults`, the one way a defaults group is merged with overrides, and `hostnameOf`. Internal
- `_agents/docs/`: the pages that ship: what each entry exports and takes
- `skill/`: the `cubicecho-server-kit` skill, which ships too: how a server wires each entry, and why. Edit it here, never in `.claude/`
- `.claude/skills/cubicecho-server-kit/SKILL.md`: a pointer at `skill/`, so this repo's agent reads the copy servers take
- `scripts/check-skill-files.mjs`: in `docs:check`. No skill file over 25 KB, a contents list past 300 lines, every link resolves, and the Versions table in `skill/SKILL.md` gives every peer its range in `package.json`
- `scripts/versions-table.mjs`: the one reader of that table, which `check-skill-files.mjs` and `set-kit-version.mjs` (the `version` script, at a release) share, so a row the check accepts is one a release can write

## Rules

**Always**
- One entry point per folder, in `exports`. An entry imports only its own peers.
- No `process.env`, no `process.exit` (`stopOnSignals` is the one exception: exiting is what it is for), and no logging but through a `log` parameter, a `Logger` from `src/log/` that defaults to `consoleLogger`. The app decides all three. Each line picks its level, and an error goes in `fields.error` through `serializeError`, never with a value it carried.
- A failure an operator can fix is a `DatabaseBootError` whose message says how. It never holds a credential.
- Nothing is changed on a server before it has been checked.
- A defaults group is merged with `withDefaults`, never a bare spread, which copies an explicit `undefined` over the default. Units, SQLSTATE codes and the Postgres majors are named once, in `src/consts.ts`.
- An API change updates its page in `_agents/docs/`, and the file in `skill/` that wires it.
- The skill covers what a server does with the kit. What a server is built of beyond it (archetypes, the drizzle-graphql schema, Docker, CI, the test harness) is the separate `cubicecho-backend` skill, so it stays out of `skill/`.

**Ask first**: a new dependency or peer, a change to a peer range, a higher `MIN_POSTGRES_MAJOR` (a major release).

**Never**: own an app's `createApp`, schema or auth instance. A setting every app overrides does not belong here.
