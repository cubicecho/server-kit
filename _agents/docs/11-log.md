# Logging

`@cubicecho/server-kit/log` is the one logger type every kit entry that logs takes as `log`. It needs no peer.

```ts
import { consoleLogger, fromPino, type Logger } from '@cubicecho/server-kit/log';
import pino from 'pino';

// Made once at boot, and passed to each kit function that takes a `log`.
const log: Logger = fromPino(pino());

await prepareDatabase(db, { url, isProduction, log });
const yoga = createYoga({ schema, logging: graphqlLogger(log), requestId: REQUEST_ID });
stopOnSignals(server, { before, after, log });
```

- `Logger` is `{ info, warn, error }`, each `(message: string, fields?: LogFields)`. `LogFields` is a plain record. An `Error` goes in `fields.error`, whole, so the stack and the `cause` chain reach the sink.
- Leave `log` out and a function uses `consoleLogger`: `info` to `console.info`, `warn` to `console.warn`, `error` to `console.error`. It prints the message, the other fields when there are any, then the error, which Node prints with its stack and causes.
- `fromPino(logger)` wraps a pino logger or child. It calls `logger[level](fields, message)`, pino's argument order, with `error` passed as `err`, the key pino's error serializer reads. pino is matched by shape (`PinoLike`), so the kit does not depend on it.
- Any other sink is three functions: `{ info: (message, fields) => …, warn: …, error: … }`.
- The kit picks each line's level: `info` for what a server is doing (a database created, a shutdown under way, an announcement started or stopped), `warn` for what it carries on through (a retry, a lock held by another process, a server newer than tested, a shutdown out of time, a failed announcement), `error` for a failure (a health check, a request Yoga masked, a file that could not be read, an OIDC sign-in, a shutdown).
- Every message keeps its `[subsystem]` tag (`[db]`, `[server]`, `[graphql]`), and the fields repeat what the message says that a query would filter on, such as `code`, `signal` or `requestId`.
- What takes a `log`: `prepareDatabase` (01-database.md), `checkPostgresVersion` (03-testing.md), `graphqlLogger` (05-graphql.md), `checkHealth`, `createStaticHandler`, `mountAuthRedirects` and `stopOnSignals` (06-http.md), `holdPostgresLock` (08-lock.md) and `createLanAdvertiser` (09-discovery.md).
