# Tunable values: the kit's groups and the server's

Which `<CONCEPT>_DEFAULTS` groups the kit owns, which a server keeps in its own `defaults.ts`, and how one is overridden.

Every limit, timeout, size and lifetime a server uses is a member of a read-only group (`coding-standards` P22; the shape is in `cubicecho_typescript`, "Defaults"). No module states a tunable number of its own. A server's groups are in `server/src/core/defaults.ts` (an app's `POOL_DEFAULTS` is in its db package); unit conversions are in `core/consts.ts`.

## The groups

| Group | Tunes | Read by | Owned by |
|---|---|---|---|
| `DATABASE_DEFAULTS` | connect timeout, retry backoff | `prepareDatabase`, config.ts | kit, `/db` |
| `HTTP_DEFAULTS` | the body cap, the shutdown timings, how long hashed files are cached | app.ts, `stopOnSignals`, `createStaticHandler` | kit, `/http` |
| `LOCK_DEFAULTS` | how long to wait for another process to let go of the lock, and how often to look | `holdPostgresLock` | kit, `/lock` |
| `AUTH_DEFAULTS` | session and link lifetimes | `authPreset`, `signInPlugins` | kit, `/auth` |
| `SETUP_DEFAULTS` | how long an open setup lasts, the shortest setup code, how long one claim keeps others out (`claimSeconds`, 60) | `createSetupGate`, `setupProblem` | kit, `/auth` |
| `PAIRING_DEFAULTS` | how long the trusted mode's pairing window stays open | `createPairingWindow` | kit, `/auth-mode` |
| `RATE_LIMIT_DEFAULTS` | the sign-in throttle, and any other route's | `createRateLimiter` | kit, `/rate-limit`, re-exported from `/auth` |
| `OPERATION_LIMIT_DEFAULTS` | page sizes, tokens, depth, aliases, cost | build-schema.ts, `useOperationLimits` | kit, `/graphql` |
| `MCP_DEFAULTS` | selection depth, tool schema budgets | `toolOptions`, `checkMcpBudget` | kit, `/mcp` |
| `NAME_DEFAULTS` | how long a name may be | `nameSchema` | kit, `/names` |
| `SERVER_DEFAULTS` | the port, which proxy hops are trusted | config.ts | server |
| `SECRET_DEFAULTS` | the shortest secret, whether setup is open | config.ts, preflight.ts | server |
| `OIDC_DEFAULTS` | what the environment's provider is called, how its secret is sent | config.ts | server |
| `POOL_DEFAULTS` | close timeout | the db client | server |
| `<TABLE>_DEFAULTS` | how long each string column may be | the zod schemas (graphql.md) | server |
| `<DOMAIN>_DEFAULTS` | a scheduler's poll interval, a runner's concurrency | that folder | server |

**A group the kit owns is never copied into the server.** The server passes an override where the thing is built (`useOperationLimits({ maxCost })`, `createRateLimiter({ maxAttempts })`, `toolOptions({ selectionDepth })`, `prepareDatabase(db, { connectTimeoutMs })`), and the override's value is a member of a group of the server's own, with the reason in its doc comment.

## The server's own

```ts
// core/defaults.ts. Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Where this server listens, and whom it believes. */
export interface ServerSettings {
  /** The port to listen on. `PORT` overrides it. */
  port: number;
  /** Express `trust proxy`: which hops may set X-Forwarded-For. False trusts none. `TRUST_PROXY` overrides it. */
  trustProxy: boolean | number | string;
}

export const SERVER_DEFAULTS: Readonly<ServerSettings> = Object.freeze({ port: 3000, trustProxy: false });

/** Who may get in, and for how long a new instance may be set up. */
export interface SecretSettings {
  /** Shortest signing secret production accepts, in characters. `openssl rand -hex 32` gives twice this. */
  minSecretLength: number;
  /** Whether anyone who can reach an instance with no account may set it up (auth.md). `OPEN_SETUP` overrides it. */
  openSetup: boolean;
}

export const SECRET_DEFAULTS: Readonly<SecretSettings> = Object.freeze({ minSecretLength: 32, openSetup: false });

/** The environment's OIDC provider (sso.md). Pairing's own settings are the package's `PAIRING_DEFAULTS`. */
export interface OidcSettings {
  /** What its button says. `OIDC_NAME` overrides it. */
  providerName: string;
  /** How its client secret is sent. The spec's default. `OIDC_CLIENT_AUTH` overrides it. */
  clientAuth: 'client_secret_basic' | 'client_secret_post';
}

export const OIDC_DEFAULTS: Readonly<OidcSettings> = Object.freeze({ providerName: 'SSO', clientAuth: 'client_secret_basic' });
```

- **Every group is read-only**: typed `Readonly<…Settings>` and frozen, so nothing changes a default while the process runs, and a test passes an override instead of editing one.
- **These have an env var today:** `PORT`, `TRUST_PROXY`, `OPEN_SETUP`, `DB_CONNECT_TIMEOUT_MS`, `OIDC_NAME` and `OIDC_CLIENT_AUTH`, each through a getter in config.ts that falls back to the member (the `cubicecho-backend` skill's deploy.md). Changing a member means changing its comment in `.env.example` in the same commit.
- **Giving another group an outside source is a feature, decided one group at a time.** The limit groups are security bounds: don't add an env var for one in passing.
- **These stay where they are, because nobody tunes them:** the unit conversions, `DEV_SECRET` and `PLACEHOLDER_SECRET` (auth.md), `LISTEN_HOST` (boot.md), and the values a test makes up.
- **One file until it is too long to scan.** Then ask what should happen next, most likely a `defaults/` folder with one module per group.

## core/consts.ts and HttpStatus

Unit conversions are facts (`MS_PER_SECOND`, `SECONDS_PER_MINUTE`, `SECONDS_PER_DAY`), so they are in `consts.ts`. HTTP statuses are a vocabulary, and it is the kit's: `HttpStatus` from `/http`. A status the kit lacks is added to the kit. An older repo with both in `wire.ts` moves the units to `consts.ts`, imports `HttpStatus`, and deletes the file.
