# Boot and the Express app

How a server's `index.ts`, its db client and `createApp` are wired from `/db`, `/http`, `/graphql`, `/lock` and `/log`.

**Contents:** [The db client](#the-db-client) · [index.ts: boot only](#indexts-boot-only) ·
[http/app.ts: build the app, don't run it](#httpappts-build-the-app-dont-run-it) ·
[graphql/handler.ts](#graphqlhandlerts) · [Shutdown](#shutdown) · [One process per database](#one-process-per-database) · [Logging](#logging) ·
[Health and static files](#health-and-static-files) · [DNS-rebinding guards](#dns-rebinding-guards) ·
[In a service](#in-a-service)

Paths are an app's (`server/src/`, and a `db` workspace). A service is one package with the same folders under `server/`; the `cubicecho-backend` skill's app.md and service.md have the layouts.

## The db client

```ts
// db/src/index.ts (a service: server/db/client.ts)
import { connectionOptions } from '@cubicecho/server-kit/db';
import { POOL_DEFAULTS } from './defaults.ts';
import { relations } from './relations.ts';

const url = process.env.DATABASE_URL ?? '';
if (url === '') {
  throw new Error('DATABASE_URL is not set. Set it in .env, for example postgres://app:app@localhost:5432/app.');
}

const isProduction = process.env.NODE_ENV === 'production';
const { drizzle } = await import('drizzle-orm/postgres-js');

/** The app's Drizzle client. Doesn't connect until the first query. */
export const db = drizzle({ connection: { url, ...connectionOptions(url, isProduction) }, relations });
export type DB = typeof db;

/**
 * Closes the pool at shutdown, after the server has drained.
 *
 * @returns Resolves once every connection is closed. Queries still running are cancelled after `closeTimeoutSeconds`.
 */
export const closeDatabase = (): Promise<void> => db.$client.end({ timeout: POOL_DEFAULTS.closeTimeoutSeconds });
```

- **`connectionOptions` drops migration notices, and forces TLS in production to a host that is not private.** `requiresSsl` reads every host postgres-js will try (a list, the query's `host`, a unix socket), and is false only when each is localhost, a dotless name (a compose service), a private address or suffix (`.lan`, `.local`, `.internal`, `.home.arpa`) or a socket, or when the URL's query sets a non-empty `sslmode` or `ssl`. TLS the driver already demands (`?sslrootcert=system`, `PGSSLMODE=verify-full`) is never replaced by `require`, which would skip the certificate check. A string the driver can't read gets TLS forced. Self-hosters on a NAS must not need certificates.
- postgres-js doesn't connect until the first query, which is why codegen and Docker builds work with a placeholder `DATABASE_URL`.
- `POOL_DEFAULTS` (`closeTimeoutSeconds: 5`) is the server's own group (defaults.md). Reaching Postgres is the kit's `DATABASE_DEFAULTS`.
- Tests don't call `closeDatabase`: each file closes its own PGlite (the `cubicecho-backend` skill's testing.md).

## index.ts: boot only

```ts
import './core/preflight.ts';

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeDatabase, db } from '@cubicecho/<app>-db';
import { createSetupGate, isSetUp, setupNotice } from '@cubicecho/server-kit/auth';
import { DatabaseBootError, prepareDatabase } from '@cubicecho/server-kit/db';
import { stopOnSignals } from '@cubicecho/server-kit/http';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { createAuth } from './auth/better-auth.ts';
import { appUrl, databaseUrl, dbConnectTimeoutMs, isProduction, oidcConfig, openSetup, port, setupCode } from './core/config.ts';
import { createAppPubSub } from './graphql/pubsub.ts';
import { createApp } from './http/app.ts';

/** Every interface. The container's port mapping decides who can reach it. */
const LISTEN_HOST = '0.0.0.0';

// Captured first: an open setup closes a fixed time from here (auth.md).
const startedAt = new Date();
const __dirname = dirname(fileURLToPath(import.meta.url));

// Before migrating, so a server that is too old is refused with nothing changed.
try {
  await prepareDatabase(db, { url: databaseUrl(), isProduction: isProduction(), connectTimeoutMs: dbConnectTimeoutMs() });
} catch (error) {
  if (error instanceof DatabaseBootError) {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

// At boot, so `docker compose up` on a fresh volume is the whole install.
await migrate(db, { migrationsFolder: join(__dirname, '../../db/drizzle') });

const pubsub = createAppPubSub();
const setupGate = createSetupGate({ code: setupCode(), open: openSetup(), startedAt });
const auth = createAuth(db, { pinned: oidcConfig(), setupGate });
// The pairing plugin reads the providers at its first request. This finds a bad table now (sso.md).
await auth.api.listOidcProviders({ headers: new Headers() });
const needsSetup = (await isSetUp(auth)) === false;
const app = createApp({ db, auth, pubsub, staticDir: join(__dirname, '../../app/dist') });

const server = app.listen(port(), LISTEN_HOST, () => {
  console.log(`[server] ready at ${appUrl()}`);
  if (needsSetup) {
    // Holds the code when the server made it up. The only place it is written.
    console.log(`[setup] ${setupNotice(setupGate)}`);
  }
});
stopOnSignals(server, { after: closeDatabase });
```

`prepareDatabase`:

- **Too old refuses, newer warns.** The minimum is the kit's `MIN_POSTGRES_MAJOR`, 18. Nothing is created or changed on a server before it has been checked.
- **A server with an extension lists it:** `extensions: ['vector']`. It asks what the server *can* create, since the migration creates it. Compose and CI use an image that ships it (`pgvector/pgvector:pg18`), and PGlite gets it in its constructor in tests.
- A server that hangs up while starting, as a published Docker port can, is retried like one that refuses the connection.
- A wrong password is not retried: waiting won't fix config. Only a `DatabaseBootError` is printed as a sentence; anything else is a bug and keeps its stack.
- `dbConnectTimeoutMs()` falls back to `DATABASE_DEFAULTS.connectTimeoutMs` when `DB_CONNECT_TIMEOUT_MS` is unset.
- Preflight checks configuration only. Postgres coming up after the app is normal, which is why reachability is `prepareDatabase`'s job.

index.ts has no logic worth a unit test. Everything it wires is a factory that takes its dependencies, and the CI `boot` job (the `cubicecho-backend` skill's deploy.md) is what tests this file.

## http/app.ts: build the app, don't run it

`createApp` takes everything it talks to and returns the Express app. It doesn't listen, migrate or start timers, so a test builds the real app against PGlite and drives it over HTTP (testing.md).

```ts
import type { DB } from '@cubicecho/<app>-db';
import { createRateLimiter, type RateLimiter } from '@cubicecho/server-kit/auth';
import { checkHealth, createStaticHandler, HTTP_DEFAULTS, HttpStatus, mountAuthRedirects } from '@cubicecho/server-kit/http';
import express, { type Express } from 'express';
import type { Auth } from '../auth/better-auth.ts';
import { appUrl, serverUrl, trustProxy, version } from '../core/config.ts';
import { createGraphQLHandler } from '../graphql/handler.ts';
import { type AppPubSub, createAppPubSub } from '../graphql/pubsub.ts';

/** What the app talks to. Tests pass PGlite and a test auth. */
export interface AppDeps {
  db: DB;
  auth: Auth;
  /**
   * Subscription bus. Pass it when background work publishes too.
   * @defaultValue `createAppPubSub()`
   */
  pubsub?: AppPubSub;
  /**
   * Sign-in throttle. Tests pass a tighter one.
   * @defaultValue `createRateLimiter()`
   */
  limiter?: RateLimiter;
  /** The built SPA's directory. Left out in tests. */
  staticDir?: string;
}

/**
 * Builds the Express app: /graphql, /healthz, the OIDC redirects and the SPA.
 *
 * @param deps - What the app talks to.
 * @returns The app, not listening.
 */
export function createApp({ db, auth, pubsub = createAppPubSub(), limiter = createRateLimiter(), staticDir }: AppDeps): Express {
  const app = express();
  // Which proxy hops may set X-Forwarded-For. `req.ip` feeds the rate limiter.
  app.set('trust proxy', trustProxy());
  const graphql = createGraphQLHandler({ db, auth, pubsub, limiter });

  // Yoga reads a body Express already parsed, so this is where the size cap goes. Over it: 413.
  app.use(graphql.graphqlEndpoint, express.json({ limit: HTTP_DEFAULTS.bodyLimit }));
  // `all`, not `use`: a mounted `use` strips the path, and Yoga matches graphqlEndpoint itself.
  app.all(graphql.graphqlEndpoint, (req, res) => graphql(req, res));
  // Before the static handler, whose SPA fallback would answer 200 while the database is down.
  app.get('/healthz', async (_req, res) => {
    const health = await checkHealth(db, version());
    const status = health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable;
    res.status(status).json(health);
  });
  // Always, because a provider can be paired while the server runs (sso.md).
  mountAuthRedirects(app, { auth, serverUrl: serverUrl(), appUrl: appUrl() });
  if (staticDir !== undefined) {
    app.use(createStaticHandler(staticDir));
  }
  return app;
}
```

- `express.json` only parses `application/json`, which is what every client sends. Don't add parsers for other types. Uploads get their own route with their own limit.
- **Never a bare `express.json()`**: its 100 kB default is an accident, not a decision. `/mcp` sits behind the same `HTTP_DEFAULTS.bodyLimit` (mcp.md).
- **CORS:** the SPA is same-origin in production, so leave `cors()` out. A separate origin gets `cors({ origin: [appUrl()] })`. Replace any bare `cors()` you find.

## graphql/handler.ts

```ts
import { graphqlLogger, REQUEST_ID, useIntrospectionGate, useOperationLimits } from '@cubicecho/server-kit/graphql';
import type { Request } from 'express';
import { createYoga } from 'graphql-yoga';
import { isProduction } from '../core/config.ts';
import { type Context, type ContextDeps, createContextFactory } from '../core/context.ts';
import { createSchema } from './build-schema.ts';

/** What Express hands Yoga alongside the fetch Request. */
interface ServerContext {
  /** The Express request. Absent when a test calls `yoga.fetch`. */
  req?: Request;
}

/**
 * Builds the Yoga handler for /graphql.
 *
 * @param deps - The database, auth, subscription bus and sign-in throttle.
 * @returns The Yoga instance, callable as Express middleware.
 */
export function createGraphQLHandler(deps: ContextDeps) {
  const { schema } = createSchema(deps.db);
  const contextFor = createContextFactory(deps);
  return createYoga<ServerContext, Context>({
    schema,
    graphqlEndpoint: '/graphql',
    graphiql: isProduction() === false,
    // Masked errors are logged here with their real cause (graphql.md). The server's Logger goes in, when it has one.
    logging: graphqlLogger(),
    requestId: REQUEST_ID,
    // Only a person introspects in production (graphql.md, "Introspection").
    plugins: [useOperationLimits(), ...(isProduction() ? [useIntrospectionGate<ServerContext>({ allow: isPerson(contextFor) })] : [])],
    // Express's view of the client address, which honors `trust proxy`.
    context: ({ request, req }) => contextFor(request.headers, req?.ip),
  });
}
```

- **Every `createYoga` passes `logging: graphqlLogger()` and `requestId: REQUEST_ID`.** `graphqlLogger(log)` takes the server's `Logger` ("Logging" below). Yoga 6 has no `YogaLogger` type, and the object of four functions Yoga 5 took now fails every request with "log.child is not a function". Yoga also trusts an incoming `x-request-id` unless told not to.
- `createGraphQLHandler` leaves its return type to inference: Yoga's server type is long, and nothing outside app.ts names it.
- `createContextFactory` and `Context` are in core/context.ts (auth.md, "Context").
- `isPerson(contextFor)` is the server's own: it returns `(request, { req }) => Promise<boolean>`, reading the caller with `contextFor(request.headers, req?.ip)` and answering whether it is a person. It returns `false` for a caller the factory refuses, rather than throwing.

## Shutdown

`docker stop`, a redeploy and Ctrl-C all send a signal. Without a handler, Node ignores SIGTERM as PID 1, Docker waits its 10 s and kills it, and whatever was in flight is cut off. `stopOnSignals` stops accepting connections, lets running requests finish, closes what they used, and exits within `HTTP_DEFAULTS.shutdownDeadlineSeconds` (8). A second signal exits at once.

- `before` stops starting new work (timers, queue pollers) as soon as the signal arrives, while the server drains, and gets `drainSeconds`. `after` closes what requests were using (MCP sessions, the pool) once the server has drained. A third argument overrides the timings (`drainSeconds`, `cutOffSeconds`, `shutdownDeadlineSeconds`).
- The server stops accepting at once, and each connection is closed as soon as its last request ends, so a drain is as long as the slowest request, not `drainSeconds`.
- **`cutOff` ends what never finishes on its own.** An SSE subscription stays open until the client leaves, so the drain would run to its deadline and cut the socket, and the client would read a reset. `cutOff` runs at the drain deadline and is awaited before the connections are cut: end every open stream there (complete the run bus's watchers, return the pubsub iterators), so each client reads a clean end and reconnects. A server with subscriptions passes it. If it throws, or has not finished after `cutOffSeconds` (1), the server still closes.
- **A step that throws, or hangs, doesn't skip the others.** A failed or stuck `before` still drains, and a failed `cutOff` still runs `after`, so the pool and MCP sessions are always closed. Each failure is logged as an `error` with its `step`, and the process exits 1 instead of 0.
- Keep the handle `app.listen` returns. It is the only way to drain.
- The Dockerfile's `CMD` stays in exec form, `["node", "server/src/index.ts"]`, so node gets the signal. `npm start` or `sh -c` swallow it.
- Background work that `before` stops must tolerate being cut off mid-item: its queue lives in a table, so the next boot resumes it.
- Register it before any long boot-time work (draining a queue), so a stop during that work still shuts down cleanly.
- A server that announces itself closes its `createLanAdvertiser` first in `before`, so the goodbye goes out while it still answers (discovery.md).

## One process per database

A server that keeps what it serves in memory (a cache it never re-reads, a scheduler's timers, a run bus) is wrong the moment a second copy writes to the same database. `holdPostgresLock` from `/lock` makes it the only one: a Postgres advisory lock held on a connection of its own. A server that only answers requests from the database doesn't need it.

```ts
import { DatabaseLockError, holdPostgresLock } from '@cubicecho/server-kit/lock';
import pg from 'pg';

// A client of its own, never one from a pool, with keepAlive so a dead connection is noticed.
const session = new pg.Client({ connectionString: databaseUrl(), keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
const releaseLock = await holdPostgresLock(session, {
  app: '<app>',
  // The same in every version, or two versions run side by side.
  key: '<app>',
  onLost: (error) => {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  },
});
```

- **Take it after `prepareDatabase` and before `migrate()`**, so two copies starting together never both migrate.
- **`onLost` ends the process at once, writing nothing more**: another process may hold the lock by then. Run the server under something that restarts it (compose's `restart: unless-stopped`). If `onLost` throws, the kit logs it as an `error` and the process keeps running, so call `process.exit` first.
- **Call it inside the same `try` as `prepareDatabase`.** `DatabaseLockError` is a `DatabaseBootError`, so that `catch` prints it as a sentence and exits. Its `code` is `DATABASE_IN_USE` or `DATABASE_LOCK_LOST`.
- **Leave `advice` out unless the server knows better.** The refusal then ends with `DEFAULT_LOCK_ADVICE`: stop the other one, or wait for Postgres to drop a dead connection's lock. A server run one way only says so (`'Stop the other container first.'`).
- A restarted container can start before the old one has stopped, so it waits `LOCK_DEFAULTS.waitMs` (15 s) for the holder to let go, and says who holds it.
- **Shutdown releases it last:** `after` closes the pool, then calls `releaseLock()`, so the last write is in before another process may start.
- The lock's connection is `pg`, which the server installs; the kit needs no peer for it. After a silent network loss Postgres holds the old connection's lock until it notices, so a restart is refused until then.

## Logging

Every kit function that logs takes a `log`, one `Logger` from `/log`: `{ info, warn, error }`, each `(message, fields?)`. Leave it out and the lines go to the console through `consoleLogger`.

```ts
import { fromPino, type Logger } from '@cubicecho/server-kit/log';
import pino from 'pino';

// core/log.ts, made once. A server on the console needs none of this.
export const log: Logger = fromPino(pino());
```

- **Make one and pass it to each**: `prepareDatabase`'s and `holdPostgresLock`'s options, `stopOnSignals`'s steps, `createStaticHandler`'s, `mountAuthRedirects`'s and `mountProtectedResourceMetadata`'s options, `checkHealth`'s third argument, `createLanAdvertiser`'s deps, `graphqlLogger(log)`, and `checkPostgresVersion`'s second argument in tests. A server that logs to the console passes nothing.
- **The kit picks the level**: `info` for what the server is doing, `warn` for what it carries on through, `error` for a failure. An error goes in `fields.error`; `fromPino` hands it to pino as `err`.
- **No logged error carries a value.** `serializeError` keeps each error of the chain as its name, message, code and stack frames, never a driver's `detail`, `where` or parameters, which quote rows. The kit's own lines go through it, and so does `fields.error` in `consoleLogger` and `fromPino`. A sink of the server's own calls it too.
- Any other sink is three functions, each passing `fields.error` through `serializeError`. A server's own lines go through the same `Logger`, with their `[subsystem]` tag (graphql.md).

## Health and static files

- **`/healthz` answers `{ ok, version }` and never says why it is not ok.** Pass the auth mode as `checkHealth`'s fourth argument and it says `authMode` too ([auth-modes.md](auth-modes.md)). Anyone may ask, and a driver's error names hosts. `checkHealth` round-trips to Postgres and logs the error with its cause, so monitoring that wants the reason reads the log.
- `createStaticHandler` serves the built app: `/assets/` and `/_expo/` files are kept for a year (`HTTP_DEFAULTS.immutableCacheSeconds`, overridden as its second argument), and one that is gone is a 404. Any other path that is not a file is `index.html`.
- **It answers every path**, so `/healthz`, `/mcp` and `mountAuthRedirects` are mounted before it.
- **A status sent by hand is an `HttpStatus` member.** One the kit lacks is added to the kit, never to the server (defaults.md).
- **A door that speaks OpenAI's API answers its own failures in OpenAI's envelope**: `res.status(failure.status).json(openAiErrorBody(failure, message, param))`. The failures every such door has are `ModelFailure`; a server spreads them into its own object beside the ones only it has (a run cancelled, a worker offline), each an `OpenAiFailure`. The kit's page is `_agents/docs/06-http.md`.

## DNS-rebinding guards

A page on another site can point a name of its own at this machine and have the browser talk to a server on the LAN or on loopback as if it were that site. Two guards in `/http` stop it, mounted in front of each door a browser should not reach from elsewhere (`/graphql`, `/mcp`, `/v1`), before the door's own auth:

```ts
import { createHostMiddleware, createOriginMiddleware, HttpStatus, OpenAiErrorType, openAiErrorBody } from '@cubicecho/server-kit/http';

// Read on every request, so a change in settings takes effect without a restart.
const allowedOrigins = () => settings().allowedOrigins;
const ownNames = () => [names.host, `${names.host}.local`, serverUrl(), appUrl(), ...allowedOrigins()];
app.use(['/graphql', '/mcp'], createHostMiddleware(ownNames), createOriginMiddleware(allowedOrigins));
// A door with its own envelope passes its own refusal.
const refused = { status: HttpStatus.Forbidden, type: OpenAiErrorType.Permission, code: 'forbidden' };
app.use('/v1', createOriginMiddleware(allowedOrigins, (res, message) => {
  res.status(refused.status).json(openAiErrorBody(refused, message));
}));
```

- **`createOriginMiddleware`** passes no `Origin` (native clients send none), a loopback one on any port, or one in the allowlist. A rebound request carries the attacker's origin.
- **`createHostMiddleware`** passes a `Host` that is loopback, an address of one of the machine's interfaces, or one of the server's names. The port is never compared. A rebound request carries the attacker's name as `Host`, and the browser treats the answer as same-origin, so this is the guard that holds when a browser sends no `Origin` (a plain `GET`).
- **The names are the app's to list.** An entry is a host name or a URL whose host counts, so the server URL, the app URL and the allowed origins go in as they are. `discoveryNames().host` is the machine's own name; add `<host>.local` when the server announces over mDNS, and any LAN name operators use (`framework.lan`). A name left out is a 403 `Host "framework.lan" is not allowed`, fixed in settings.
- Both refuse with a 403 whose default body is `{ error, code: 'FORBIDDEN' }` (`sendForbidden`). `reject(res, message)` writes it in the door's own envelope instead.
- They are building blocks with no mode of their own: which doors get which guard, and when the host guard runs, is the server's (and the auth modes', #52) to decide.

## In a service

One package, and `/mcp` beside `/graphql`. `createApp` returns the MCP handler too, so shutdown can close its sessions:

```ts
export function createApp({ dist, limiter = createRateLimiter(), ...deps }: AppDeps): BuiltApp {
  const app = express();
  app.set('trust proxy', trustProxy());
  // Already wrapped by applyPermissions. One instance, shared with /mcp.
  const { schema } = createSchema(deps.db);
  const contextFor = createContextFactory({ ...deps, limiter });
  const yoga = createYoga<{ req?: express.Request }, Context>({
    schema,
    graphqlEndpoint: '/graphql',
    graphiql: isProduction() === false,
    logging: graphqlLogger(),
    requestId: REQUEST_ID,
    plugins: [useOperationLimits(), ...(isProduction() ? [useIntrospectionGate({ allow: isPerson(contextFor) })] : [])],
    context: ({ request, req }) => contextFor(request.headers, req?.ip),
  });
  const mcp = createMcpHandler(schema, contextFor);

  // One cap for both doors.
  const json = express.json({ limit: HTTP_DEFAULTS.bodyLimit });
  app.use(yoga.graphqlEndpoint, json);
  app.all(yoga.graphqlEndpoint, (req, res) => yoga(req, res));
  app.all('/mcp', json, mcp);
  mountAuthRedirects(app, { auth: deps.auth, serverUrl: serverUrl(), appUrl: appUrl() });
  app.get('/healthz', async (_req, res) => {
    const health = await checkHealth(deps.db, version());
    res.status(health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable).json(health);
  });
  if (dist !== undefined) {
    app.use(createStaticHandler(dist));
  }
  return { app, mcp };
}
```

```ts
// index.ts, after prepareDatabase, migrate and createAuth as above
const runs = createRunBus();
const { app, mcp } = createApp({ db, auth, runs, dist: path.join(ROOT, 'dist') });
const server = app.listen(port(), () => console.log(`[server] ready at http://localhost:${port()}/graphql`));

// Background work starts after listen. Its queues live in tables, so a restart resumes them.
const scheduler = startScheduler({ db, runs });
stopOnSignals(server, {
  before: () => scheduler.stop(),
  after: async () => {
    await mcp.close();
    await closeDatabase();
  },
});
await drainQueue({ db, runs });
```

The run bus, the scheduler and `createMcpHandler` are the server's own (the `cubicecho-backend` skill's realtime.md, and mcp.md here).
