# Database boot

`@cubicecho/server-kit/db` makes a Postgres database ready to migrate: it waits for the server, creates the database when it is missing, and refuses a server the app cannot run on. It needs `postgres`, an optional peer: 4, or 3.4 in an app not yet moved. 3.4 ends the process when a connection drops while a transaction is running a query.

```ts
import { connectionOptions, DatabaseBootError, prepareDatabase } from '@cubicecho/server-kit/db';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

const url = process.env.DATABASE_URL ?? '';
const isProduction = process.env.NODE_ENV === 'production';
const db = drizzle({ connection: { url, ...connectionOptions(url, isProduction) } });

try {
  await prepareDatabase(db, { url, isProduction, extensions: ['vector'] });
} catch (error) {
  if (error instanceof DatabaseBootError) {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  }
  throw error;
}
await migrate(db, { migrationsFolder: 'drizzle' });
```

- Call it before `migrate`. It checks the version and the extensions before it creates or changes anything.
- `extensions` names what the migrations create. It asks what the server can create, so the migration still creates it.
- A server older than `MIN_POSTGRES_MAJOR` (18) is refused. One newer than `testedMajor` gets a `warn` through `log`; it defaults to `TESTED_POSTGRES_MAJOR`, the newest the kit is tested on.
- The database it creates is the one the installed driver connects to: postgres-js 4 percent-decodes the URL's path (`/my%20app` is `my app`), 3.4 does not.
- `log` is a `Logger` (11-log.md), `consoleLogger` unless given. A retry is a `warn` with `code` and `delayMs`, a database it created an `info` with `database`.
- `connectTimeoutMs`, `firstRetryDelayMs`, `maxRetryDelayMs` and `retryBackoffFactor` override `DATABASE_DEFAULTS`.
- Any other error is the driver's own, such as a wrong password. Let it surface.
- `requiresSsl(url)` is false for a private host and for a URL whose query sets `sslmode` or `ssl`, which postgres-js reads alike, as written in lowercase. It reads the parsed query, so a password holding `&sslmode=` changes nothing. `connectionOptions(url, isProduction)` passes `ssl: 'require'` only when it is true, so it never overrides the URL's own choice.
- `isPrivateHost(hostname)` is what it asks: true for `localhost`, a dotless name (a compose service), a private-use suffix such as `.local` or `.internal`, and a loopback, private or link-local IPv4 or IPv6 address. Pass the URL's `hostname`, lowercased and without IPv6 brackets.
