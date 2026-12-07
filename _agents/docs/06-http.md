# HTTP

`@cubicecho/server-kit/http` has what surrounds an Express app: a clean stop, the health check, serving the built app, the two OIDC redirects, the DNS-rebinding guards, and the server's OAuth protected-resource metadata (RFC 9728) with the 401 that points at it.

```ts
import { checkHealth, createStaticHandler, HTTP_DEFAULTS, HttpStatus, mountAuthRedirects } from '@cubicecho/server-kit/http';
import express from 'express';

const app = express();
app.use('/graphql', express.json({ limit: HTTP_DEFAULTS.bodyLimit }));
app.get('/healthz', async (_req, res) => {
  const health = await checkHealth(db, version());
  res.status(health.ok ? HttpStatus.Ok : HttpStatus.ServiceUnavailable).json(health);
});
mountAuthRedirects(app, { auth, serverUrl: serverUrl(), appUrl: appUrl() });
app.use(createStaticHandler(staticDir));
```

```ts
import { stopOnSignals } from '@cubicecho/server-kit/http';

const server = app.listen(port());
stopOnSignals(server, { before: () => scheduler.stop(), after: closeDatabase });
```

- Mount `/healthz` and `mountAuthRedirects` before the static handler, which answers every path.
- `checkHealth` logs why Postgres did not answer and never says it: anyone may ask, and a driver's error names hosts. `checkHealth(db, version, log, authMode)` adds the server's auth mode (12-auth-mode.md) to the answer as `authMode`.
- `createStaticHandler` answers only `GET` and `HEAD`: any other method is a 405 with `Allow: GET, HEAD`. A path with malformed escapes or a NUL is a 400, and one that resolves outside the root is a 403.
- `createStaticHandler` keeps `/assets/` and `/_expo/` files for a year (`createStaticHandler(dir, { immutableCacheSeconds })` changes that), and answers 404 for one that is gone. Anything else that is not a file is `index.html`, and so is a path the file system cannot look up (a name too long for it, a loop of links): never a thrown error.
- `stopOnSignals` stops accepting at once, runs `before` beside the drain, runs `after` once both are done, and exits within `shutdownDeadlineSeconds`, under Docker's 10. A second signal exits at once.
- The drain closes each connection as soon as it has no request in flight, so a kept-alive client does not hold it to its deadline: it ends when the last request does.
- `cutOff` runs at the drain deadline and is awaited, for up to `cutOffSeconds` (1), before the open connections are cut: end SSE streams there, so a client reads a clean end instead of a reset. `before` gets `drainSeconds`.
- A step that throws, or outlasts its time, does not skip the rest: a failed or stuck `before` still drains, and a failed or stuck `cutOff` (the drain's step) still runs `after`. Each failure is an `error`, `[server] shutdown failed`, with `step` (`before`, `drain` or `after`) and `error` in its fields (`before did not finish in 5 s` for one that ran out of time), and the process then exits 1 instead of 0. Keep `shutdownDeadlineSeconds` over `drainSeconds` and `cutOffSeconds` together, so `after` still has time.
- `drain(server, drainSeconds, cutOff?, cutOffSeconds?)` is the drain on its own, for a server that handles its signals itself: it stops accepting, closes each connection once it is idle, and at `drainSeconds` awaits `cutOff` (for up to `cutOffSeconds`) and cuts what is still open. It resolves once the server has closed, and rejects with what `cutOff` threw, or that it did not finish, after the server has closed anyway.
- Each one that logs takes a `log`, a `Logger` (11-log.md), and uses `consoleLogger` without one: `checkHealth(db, version, log)`, `createStaticHandler(dir, { log })`, `mountAuthRedirects(app, { …, log })` and `stopOnSignals(server, { …, log })`. A failure is an `error` with the cause, through `serializeError`, in `fields.error`. `stopOnSignals` says what it is doing at `info` (with `signal`) and that it ran out of time at `warn`.
- `oidcSignInUrl` and `oidcRedirectUri` name the two OIDC routes for a provider.
- `HttpStatus` names every status a cubicecho server sends by hand. A status it lacks is added here, never in a server.
- `openAiErrorBody(failure, message, param?)` is OpenAI's error envelope, for a door that speaks OpenAI's API and writes its own answer: `res.status(failure.status).json(openAiErrorBody(ModelFailure.ModelNotFound, 'No model "x".', 'model'))`. `ModelFailure` holds the failures every such door has (a bad request or key, a body too large, a missing model, a provider that failed, is down or timed out); a server with its own spreads it into an object of its own, each member an `OpenAiFailure` whose `type` is an `OpenAiErrorType`.
- `toHeaders` copies Node's headers into fetch `Headers`, for a door that reads its own caller.

## DNS-rebinding guards

```ts
import { createHostMiddleware, createOriginMiddleware } from '@cubicecho/server-kit/http';

app.use('/mcp', createHostMiddleware(() => [names.host, serverUrl(), ...allowedOrigins()]));
app.use('/mcp', createOriginMiddleware(() => allowedOrigins()));
```

- `createOriginMiddleware(getAllowedOrigins, reject?)` passes a request with no `Origin`, a loopback one (`localhost`, `127.0.0.1`, `::1`, any port), or one `getAllowedOrigins()` lists, compared exactly. Anything else is refused: `Origin "<origin>" is not allowed`.
- `createHostMiddleware(getAllowedHosts, reject?)` passes a request with no `Host`, or one whose host (port dropped, IPv6 brackets and a trailing dot taken off, lowercased) is loopback, an address of one of the machine's interfaces, or one `getAllowedHosts()` lists. An entry is a host name, such as `nas` or `nas.local`, or a URL whose host counts. Anything else is refused: `Host "<host>" is not allowed`.
- Both read their list on every request. `reject(res, message)` writes the 403 in the caller's envelope; without it `sendForbidden` sends `{ error: message, code: 'FORBIDDEN' }` with a 403.
- `isLoopbackOrigin(origin)`, `isLoopbackHost(host)`, `hostOf(header)` (null for a value that is not a host and an optional port) and `isLocalAddress(host, interfaces?)` are the checks they use.

## Protected-resource metadata and the 401

Each server is an OAuth protected resource (RFC 9728). It says so keylessly at `/.well-known/oauth-protected-resource`, and each door at that path followed by the door's (`/.well-known/oauth-protected-resource/mcp`), where an MCP client looks first. A refusal for a missing credential points at the door's document with `WWW-Authenticate`, which is where the client starts OAuth discovery.

```ts
import {
  mountProtectedResourceMetadata,
  protectedResourceMetadataUrl,
  refuseUnauthorized,
} from '@cubicecho/server-kit/http';

mountProtectedResourceMetadata(app, {
  serverUrl: serverUrl(),
  scopes: ['notes'],
  // The paired provider's issuer, read at each request: [] before pairing.
  authorizationServers: async () => (await db.select({ issuer: ssoProviders.issuer }).from(ssoProviders)).map((row) => row.issuer),
});

const graphqlChallenge = { resourceMetadata: protectedResourceMetadataUrl(`${serverUrl()}/graphql`), scopes: ['notes'] };
refuseUnauthorized(res, graphqlChallenge, { errors: [{ message: 'Not authenticated', extensions: { code: 'UNAUTHENTICATED' } }] });
```

- `mountProtectedResourceMetadata(app, { serverUrl, authorizationServers, scopes?, paths?, log? })` serves the server's document (`resource` is `serverUrl`) and one per door in `paths`, `['/mcp', '/graphql']` unless given, whose `resource` is the door's URL. Mount it before the static handler. Anyone may read them, from any origin. When `authorizationServers()` throws, it answers 503 and logs an `error` through `log`, a `Logger` (11-log.md), `consoleLogger` unless given, with the cause through `serializeError`.
- `authorizationServers` is the app's getter: the kit reads no app state. Return the paired OIDC provider's issuer, and `[]` before pairing.
- `protectedResourceMetadata({ resource, authorizationServers?, scopes? })` is the document: `resource` without a trailing slash or fragment, `authorization_servers`, `scopes_supported`, and `bearer_methods_supported: ["header"]`. An empty list is left out, as RFC 9728 says, so before pairing there is no `authorization_servers`. Nothing in it names tenant data, a bucket or a user. It throws a `TypeError` for a resource or issuer that is not an absolute http(s) URL.
- `protectedResourceMetadataUrl(resource)` puts the well-known path, `PROTECTED_RESOURCE_WELL_KNOWN` (`/.well-known/oauth-protected-resource`), between the host and the resource's path: `https://notes.example/mcp` gives `https://notes.example/.well-known/oauth-protected-resource/mcp`.
- `bearerChallenge({ resourceMetadata, scopes?, error? })` is the header's value, `Bearer resource_metadata="…", scope="notes"`, for a refusal that is not written through Express, such as a Yoga error's `extensions.http.headers`. `refuseUnauthorized(res, challenge, body)` answers 401 with it and the body in the door's own envelope. The MCP door passes the challenge to `refuseJsonRpc` (07-mcp.md).
- One scope per server for now: the server's name. Leave all of this out where a server serves no OAuth (the `off` auth mode): nothing else depends on it.
