# Logging

`@cubicecho/server-kit/log` is the one logger type every kit entry that logs takes as `log`, and the one way an error is logged without the values it carried. It needs no peer.

```ts
import { consoleLogger, fromPino, type Logger } from '@cubicecho/server-kit/log';
import pino from 'pino';

// Made once at boot, and passed to each kit function that takes a `log`.
const log: Logger = fromPino(pino());

await prepareDatabase(db, { url, isProduction, log });
const yoga = createYoga({ schema, logging: graphqlLogger(log), requestId: REQUEST_ID });
stopOnSignals(server, { before, after, log });
```

- `Logger` is `{ info, warn, error }`, each `(message: string, fields?: LogFields)`. `LogFields` is a plain record. What went wrong goes in `fields.error`, as it was thrown.
- `serializeError(error)` turns it into a `SerializedError`: a plain object of `name`, `message`, `code` (a SQLSTATE, or a Node or kit code), `stack` and `cause`, the same again, through `cause` and a `GraphQLError`'s `originalError`, at most 10 deep and each error once. Nothing else is read, so a driver's `detail`, `where` and parameters never are; a failed query's message becomes `Failed query: <its text>`, which has placeholders, never values. `stack` is `name: message (code)` and the stack's frames: the stack's own first lines repeat a message that can carry values. A driver's message is kept: Postgres names constraints and columns there and puts the row in `detail`. Called on what it made, it hands it back. A thrown value that is not an `Error` is `{ name: typeof value, message: String(value) }`, or its tag (`[object Object]`) when it has no way to become a string.
- `serializeError` never throws, so logging a failure cannot become one. A property that cannot be read (a getter that throws, no `constructor`) is left out: `name` falls back to `Error` and `message` to `''`. A value that cannot be read at all, such as a revoked proxy, is `{ name: 'unknown', message: '[unserializable]' }`.
- Every error the kit logs is already a `SerializedError`, and `consoleLogger` and `fromPino` serialize `fields.error` too, so a server's own lines are stripped the same way. A `Logger` of the server's own calls `serializeError` on `fields.error` before writing anything.
- Leave `log` out and a function uses `consoleLogger`: `info` to `console.info`, `warn` to `console.warn`, `error` to `console.error`. It prints the message, the other fields when there are any, then the error as text: each error's `stack`, joined by `Caused by: `.
- `fromPino(logger)` wraps a pino logger or child. It calls `logger[level](fields, message)`, pino's argument order, with `serializeError(error)` passed as `err`, the key pino's error serializer reads. pino is matched by shape (`PinoLike`), so the kit does not depend on it.
- Any other sink is three functions: `{ info: (message, fields) => …, warn: …, error: … }`, each passing `fields.error` through `serializeError`.
- The kit picks each line's level: `info` for what a server is doing (a database created, a shutdown under way, an announcement started or stopped), `warn` for what it carries on through (a retry, a lock held by another process, a server newer than tested, a shutdown out of time, a failed announcement), `error` for a failure (a health check, a request Yoga masked, a file that could not be read, an OIDC sign-in, a shutdown).
- Every message keeps its `[subsystem]` tag (`[db]`, `[server]`, `[graphql]`), and the fields repeat what the message says that a query would filter on, such as `code`, `signal` or `requestId`.
- What takes a `log`: `prepareDatabase` (01-database.md), `checkPostgresVersion` (03-testing.md), `graphqlLogger` (05-graphql.md), `checkHealth`, `createStaticHandler`, `mountAuthRedirects`, `mountProtectedResourceMetadata` and `stopOnSignals` (06-http.md), `holdPostgresLock` (08-lock.md), `createLanAdvertiser` (09-discovery.md), and `checkAuthMode` and `warnStrayAuthVariables` (12-auth-mode.md).
