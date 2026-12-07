# AGENTS.md — server-kit

The server code cubicecho GraphQL backends share, published as `@cubicecho/server-kit`. How a server uses it is the `cubicecho-server-kit` skill, which lives here in `skill/` and ships in the package.

## Commands

- `npm run check`: Biome with fixes, then `tsc`
- `npm test`: Vitest. `TEST_POSTGRES_URL` and `TEST_OLD_POSTGRES_URL` add the runs on real servers, 18 and 17
- `npm run build`, then `npm run llms` and `npm run docs:check`

## Project notes

- [Vision](_agents/vision.md): what the kit is for, and what it won't do.
- [Domain model](_agents/domain-model.md): concepts, actors, lifecycles, invariants, glossary.
- [Map](_agents/map.md): where things are: each folder and the peers it needs, the scripts, CI, what is generated.
- [Decisions](_agents/decisions/): why things are the way they are.
- [Traps](_agents/traps.md): read before changing defaults groups, discovery peers, the Vitest config or CI.

These are for working on the kit. The pages in `_agents/docs/` and the skill in `skill/` ship, for servers using it. Edit the skill in `skill/`, never in `.claude/`.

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
