# Database lock

`@cubicecho/server-kit/lock` makes one process the only one that uses a database, for an app that keeps what it serves in memory. It is a Postgres advisory lock held on a connection of its own. It needs no peer: the connection is a `pg.Client` the app makes.

```ts
import { DatabaseLockError, holdPostgresLock } from '@cubicecho/server-kit/lock';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL ?? '';
const pool = new pg.Pool({ connectionString });
pool.on('error', (error) => console.warn(`[db] an idle connection dropped: ${error.message}`));

const session = new pg.Client({ connectionString, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });

let release: () => Promise<void>;
try {
  release = await holdPostgresLock(session, {
    app: 'my-app',
    key: 'my-app',
    onLost: (error) => {
      console.error(`[db] ${error.message}`);
      process.exit(1);
    },
  });
} catch (error) {
  if (error instanceof DatabaseLockError) {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  }
  throw error;
}

export async function close(): Promise<void> {
  await pool.end();
  await release();
}
```

- Take it after the database answers and before migrating.
- **`onLost` has to end the process**, at once and without writing: another process may hold the lock by then. Run the app under something that restarts it.
- `onLost` runs inside the connection's event listener, so what it throws is caught and logged as an `error` through `log`, with the error in `fields.error`, never rethrown as an uncaught exception. The process keeps running then: end it before anything can throw.
- Turn on `keepAlive`, or a connection that dies in silence goes unnoticed.
- End the pool before `release()`, so the last write is in before another process may start.
- `key` is a name, which Postgres hashes, or a `bigint`. It has to stay the same in every version of the app, or two versions run side by side.
- `waitMs` (15 s) is how long to wait for a holder to stop, and `retryDelayMs` (1 s) how often to look. They override `LOCK_DEFAULTS`.
- A `DatabaseLockError` has a `code` from `DatabaseLockErrorCode`: `DATABASE_IN_USE` when another process holds the lock, `DATABASE_LOCK_LOST` when the connection holding it dropped.
- `log` is a `Logger` (11-log.md), `consoleLogger` unless given. A lock another process holds is one `warn`, with `holder` and `waitMs`.
- A refusal ends with `advice`, or with `DEFAULT_LOCK_ADVICE` (stop the other one, or wait for Postgres to drop a dead connection's lock) when there is none. `advice: ''` adds nothing.
- Any error but a `DatabaseLockError` is the driver's own. The connection is closed either way.
- After a silent network loss, Postgres holds the old connection's lock until it notices, so a restarted process is refused until then.
