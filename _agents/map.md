# Map

Where things are in `@cubicecho/server-kit`. This file lives at `_agents/map.md` and describes the code as it is on this branch. What the concepts are is in [domain-model.md](domain-model.md); why it is shaped this way, in [decisions/](decisions/).

## Packages

One package, `@cubicecho/server-kit`, published to npm. It ships `dist/`, `llms.txt`, `_agents/docs/` and `skill/` (`files` in `package.json`).

## Folders

Each `src/` folder but `testing/` is one entry in `exports` (`@cubicecho/server-kit/<folder>`), and its `index.ts` is the entry. An entry imports only its own optional peers.

| Folder | Holds | Packages it imports (optional peers in italics) |
|---|---|---|
| `src/auth/` | The better-auth options and plugins servers share: the preset, sign-in plugins, setting up a new instance, API keys, sign-in links. Re-exports the limiter from `src/rate-limit/` | _`better-auth`_, _`@cubicecho/better-auth-oidc-pairing`_, `graphql`. The server installs _`@better-auth/sso`_ beside them for OIDC sign-in |
| `src/auth-mode/` | The `secure`, `trusted` and `off` auth modes: parsing `<APP>_AUTH_MODE`, the boot check, the network guards, the owner context for `off`, the pairing window for `trusted`. `mode.ts` names the modes without zod, so other entries can | _`zod`_, `express`, `graphql-yoga` |
| `src/columns/` | Drizzle columns that keep to the table conventions: `id()`, `moment()`, `timestamps()`, `singleton()` | `drizzle-orm` |
| `src/db/` | Making a database ready at boot: wait, create, check the version and extensions; connection options and TLS | _`postgres`_, `drizzle-orm` |
| `src/discovery/` | The names a server advertises under, its GraphQL services entry, and its LAN announcements (`_graphql._tcp`, `_mcp._tcp`, `_llm._tcp`) | _`@cubicecho/discovery-core`_; _`@cubicecho/graphql-mdns-discovery`_ (types only, at load), _`@cubicecho/mcp-discovery`_ and _`@cubicecho/provider-discovery`_, each loaded only to announce its type |
| `src/graphql/` | Coded errors, operation limits (depth, aliases, cost), the introspection gate, field refusal, zod validation and the Yoga logger | `graphql`, `graphql-yoga`, `graphql-query-complexity` (the kit's one dependency) |
| `src/http/` | Shutdown, health, the static handler, the OIDC redirects, RFC 9728 protected-resource metadata and its 401 challenge, DNS-rebinding guards, `HttpStatus` and OpenAI's error envelope | `express`, `drizzle-orm` |
| `src/lock/` | Making one process the only one that uses a database (an advisory lock) | none: the app makes the connection |
| `src/log/` | `Logger`, the one type every entry that logs takes; `consoleLogger`, `fromPino`, and `serializeError`, the one place an error is stripped of values | none: pino is matched by shape |
| `src/mcp/` | The options and caller an MCP door over a generated schema shares, the MCP gate for the auth modes, and the helpers for a hand-written stateless door. Imports only `@cubicecho/graphql-mcp`'s types. No non-test file imports `@modelcontextprotocol/*` | _`@cubicecho/mcp-host`_, _`@cubicecho/graphql-mcp`_ (types only), `express`, `graphql` |
| `src/names/` | The name rule for names people type, as a zod schema | _`zod`_ |
| `src/rate-limit/` | The in-process rate limiter and `throttle`, which sign-in and any route that takes no key use | none: no auth package, so a server without accounts can use it |
| `src/testing/` | The checks a server's tests register: schema conventions, one Postgres major, MCP budgets. Only `index.ts` imports Vitest; PGlite is loaded only by `checkPostgresVersion` | _`vitest`_, _`@electric-sql/pglite`_ |
| `src/consts.ts` | The Postgres majors, the SQLSTATE codes the kit reads (`SqlState`) and unit conversions. Internal, but the majors are exported from `/db` | |
| `src/settings.ts` | `withDefaults`, the one way a defaults group is merged with overrides, and `hostnameOf`. Internal | |
| `_agents/docs/` | The API pages that ship: what each entry exports and takes. One per entry, plus `common-mistakes.md` | |
| `skill/` | The `cubicecho-server-kit` skill, which ships: how a server wires each entry, and why. `SKILL.md` routes and holds the Versions table | |
| `.claude/skills/cubicecho-server-kit/SKILL.md` | A pointer at `skill/`, so this repo's agent reads the copy servers take. Never edit the skill here | |
| `scripts/` | `check-skill-files.mjs` (in `docs:check`: skill file sizes, contents lists, links, and the Versions table against the peers), `versions-table.mjs` (the one reader of that table), `set-kit-version.mjs` (the `version` script: writes the kit's own row at a release) | |
| `.github/workflows/` | `ci.yml`: Biome, types and tests against the newest and the lowest peer majors, then build, `llms`, `docs:check` and the package contents. `release.yml`: semantic-release on `main` | |

Tests sit beside the code they test (`*.test.ts`), with fixtures as `*.fixture.ts`.

## Entry points

| Entry | Exposes |
|---|---|
| `src/<folder>/index.ts` | The public API of `@cubicecho/server-kit/<folder>`, built to `dist/<folder>/index.js` |
| `skill/SKILL.md` | The skill a server's agent loads |
| `llms.txt` | The generated index of the API pages and exports, for agents using the package |

## Outside systems

The kit talks to nothing on its own: the app hands it the clients.

| System | Direction | Through |
|---|---|---|
| Postgres (the app's database, and its server's `postgres` database to create one) | read; `CREATE DATABASE` only when missing | `src/db/` with the app's Drizzle client and a postgres-js admin client; `src/lock/` on a connection the app makes |
| The LAN (mDNS multicast) | announce only | `src/discovery/advertiser.ts`, through the discovery libraries and `bonjour-service` |
| npm | publish | `release.yml` (semantic-release) |

## Generated and vendored

Not edited by hand.

| Path | Made by | In git |
|---|---|---|
| `dist/` | `npm run build` | no |
| `llms.txt`, `_agents/docs/exports/` | `npm run llms` (`agent-docs llms`, also in `prepack`) | no |
| `CHANGELOG.md` | semantic-release, at a release | yes, the release commit carries it |
| `@cubicecho/server-kit`'s row in `skill/SKILL.md`'s Versions table | `scripts/set-kit-version.mjs`, the `version` script, at a release | yes |
| `package-lock.json` | `npm install` | yes |
