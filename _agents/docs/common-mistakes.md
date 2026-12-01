# Common mistakes

What goes wrong when the kit is wired up slightly differently, and the fix for each.

## A second copy of drizzle-orm

`drizzle-orm` is a peer at one exact version. Pin the same version in the root `overrides` and as a root dependency, so npm installs one copy.

## Migrating before `prepareDatabase`

On a server that is too old the migrations stop partway. Call `prepareDatabase` first: it changes nothing on a server it refuses.

## Upserting a singleton on its id

Each insert has a new id, so it never conflicts on it, and the unique index refuses the row. Target the column that does conflict.

```ts
.onConflictDoUpdate({ target: instanceSettings.singleton, set: { runLimit: 5 } })
```

## Importing the testing entry in a server

`@cubicecho/server-kit/testing` imports Vitest and PGlite, which are dev dependencies. Import it only from tests.

## Taking the lock on a pool connection

The pool lends a connection out with no `error` listener, so losing it crashes the process with no word of the lock. Give `holdPostgresLock` a `pg.Client` of its own.

## A `pg.Pool` with no `error` listener

`pg` emits an idle connection's error on the pool, and Node ends a process that doesn't listen. A Postgres restart is enough. The pool has already let go of that connection, so log it and carry on.

```ts
pool.on('error', (error) => console.warn(`[db] an idle connection dropped: ${error.message}`));
```
