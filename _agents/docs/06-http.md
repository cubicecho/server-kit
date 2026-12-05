# HTTP

`@cubicecho/server-kit/http` has what surrounds an Express app: a clean stop, the health check, serving the built app, the two OIDC redirects, and the DNS-rebinding guards.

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
- `checkHealth` logs why Postgres did not answer and never says it: anyone may ask, and a driver's error names hosts.
- `createStaticHandler` keeps `/assets/` and `/_expo/` files for a year (`createStaticHandler(dir, { immutableCacheSeconds })` changes that), and answers 404 for one that is gone. Anything else that is not a file is `index.html`.
- `stopOnSignals` drains, runs `after`, and exits within `shutdownDeadlineSeconds`, under Docker's 10. A second signal exits at once.
- `cutOff` runs at the drain deadline and is awaited before the open connections are cut: end SSE streams there, so a client reads a clean end instead of a reset.
- Each one that logs takes a `log`, and uses `console` without one: `checkHealth(db, version, log)`, `createStaticHandler(dir, { log })`, `mountAuthRedirects(app, { …, log })` and `stopOnSignals(server, { …, log })`. A failure comes as `(message, error)`, so the cause keeps its stack.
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
