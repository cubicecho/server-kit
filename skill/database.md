# Tables, ids and Postgres

What `/columns` and `/db` give a server's Drizzle models, which rows get an id, and why Postgres 18 is the minimum.

**Contents:** [The columns](#the-columns) · [Ids](#ids) · [Singletons](#singletons) ·
[better-auth tables](#better-auth-tables) · [Postgres 18 and PGlite 0.5](#postgres-18-and-pglite-05) ·
[The driver](#the-driver)

Naming, foreign keys, enums, relations, migrations and querying are the `cubicecho-backend` skill's database.md.

## The columns

```ts
import { id, moment, timestamps } from '@cubicecho/server-kit/columns';
import { index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { projects } from './projects.ts';
import { users } from './users.ts';

/** A user's todo item. */
export const todos = pgTable(
  'todos',
  {
    id: id(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** null while open. */
    completedAt: moment('completed_at'),
    ...timestamps(),
  },
  (table) => [index('idx_todos_user_id').on(table.userId), index('idx_todos_project_id').on(table.projectId)],
);
```

- **`id()`, `moment()`, `timestamps()` and `singleton()` are never written out by hand.** `id()` is a UUID primary key defaulting to the database's `uuidv7()`; `moment()` is a timestamp with its time zone; `timestamps()` is `createdAt` and `updatedAt` on every mutable table.
- Because `id()` is a column default, it also covers rows written by raw SQL and backfills.
- `checkSchemaConventions` (testing.md) checks ids, join tables, time zones and foreign-key indexes from these tables, with no database.

## Ids

**Every table that holds an entity has an `id` of its own, a UUIDv7 primary key.** That includes rows nobody thinks of as entities: sessions, accounts, verifications, API keys, events, log rows. A natural key (an email, a slug, a provider's subject) gets a unique index beside the id and is never the primary key, because natural keys change and an id doesn't.

| Table | Its key |
|---|---|
| An entity | `id()` |
| One-to-one with another row (a user's settings) | `id()`, and a unique index on the reference. The parent's id is never the primary key |
| One row per instance | `id()`, and a `singleton()` column that blocks a second row |
| A join table: it only ever links two entities | The foreign keys together, no `id` |
| A row that links entities and also makes sense on its own | `id()`, and a unique index on the pair |
| Derived data | Its natural key, no `id` |

- **A join table has no id only while it is always just a join.** `project_labels` says a project has a label: `primaryKey({ columns: [table.projectId, table.labelId] })`, and an index on the second column. `group_members` has a start date and a role, so it is an entity. If you can name the thing without naming its two ends, or another table would point at it, it has an id. An existing join table with an id keeps it, since the API exposes it.
- **Derived data is the one exception, and all three must hold:** code or a trigger writes it from other tables and a user never does, nothing references its rows, and it isn't in the GraphQL schema. Telos's `change_log` is one. **An append-only log, where each row is an event that stays, is an entity.** A derived table is excused in the conventions test with its reason.
- **Why v7:** its first 48 bits are the time, so new rows land at the end of the primary-key index. A v4 id lands anywhere, which splits pages and reads cold ones on every insert.
- **`defaultRandom()` and `randomUUID()` are v4: neither makes a row's id.** On an existing table, changing the default is an ordinary migration and touches no row. v4 and v7 ids live in one `uuid` column, so never rewrite existing ids.
- **A client may send the id** of a row it shows before the server answers, made with cubeui's `newId()` (`@cubeui/new-id`), which is UUIDv7 too. Never trust one as proof of anything: tenancy checks it like any other argument.
- **An id is not a secret.** A v7 id gives away when its row was made. Anything that grants access by being known (a session token, a share link, an API key) is a separate random value in its own column, from `randomBytes` or better-auth.
- Old services' tables with text ids keep them (`legacyIds` in the conventions test). New tables use `id()`.

## Singletons

```ts
import { id, singleton, singletonRules } from '@cubicecho/server-kit/columns';

export const instanceSettings = pgTable(
  'instance_settings',
  { id: id(), singleton: singleton(), runLimit: integer('run_limit').notNull().default(2) },
  (table) => singletonRules('instance_settings', table.singleton),
);
```

**An upsert targets `singleton`, never `id`**: each insert has a new id, so it never conflicts on it, and the unique index refuses the row.

```ts
.onConflictDoUpdate({ target: instanceSettings.singleton, set: { runLimit: 5 } })
```

An older singleton with a fixed text id (`'instance'`) is converted by a migration that drops its check and key and adds the two columns. The row keeps its settings.

## better-auth tables

Declare `users`, `sessions`, `accounts`, `verifications`, `sso_providers` (sso.md) and `apikeys` (with the api-key plugin) as ordinary Drizzle tables in `models/`, each with `id()`. They are generated and migrated like everything else.

- `authPreset` sets `generateId: 'uuid'`, which on Postgres makes better-auth leave the id out of the insert, so the column default fills it. Don't add a generator function.
- better-auth gives some `verifications` rows an id made from a hash, so a value can be spent once. Those are not v7; leave them.
- Pass the tables to the preset explicitly (auth.md): the rc drizzle instance is keyed by relations, so the adapter can't discover them.
- None of them is in the GraphQL schema: they are `AUTH_TABLES` and `SERVER_TABLES` in tenancy.ts (the `cubicecho-backend` skill's schema.md).

## Postgres 18 and PGlite 0.5

**Postgres 18 or later in production, PGlite ^0.5 in tests** (PGlite 0.5 is Postgres 18). Both have `uuidv7()` built in; on older ones `pushSchema` and migrations fail with "function uuidv7() does not exist".

- `prepareDatabase` refuses an older server before any migration runs (boot.md), so a migration that needs 18 never reaches 17.
- **One major per repo:** both compose files and CI agree, and PGlite is never behind them. `checkPostgresVersion` holds it (testing.md).
- **A server still on 17 adopts all of this in one release, announced as breaking:** the move to 18, `prepareDatabase`, `id()` as the default, and the two schema tests. Moving the data volume is an operator's job with a procedure of its own (the `cubicecho-backend` skill's deploy.md, "Moving to Postgres 18"). Until that release, new tables use `uuid('id').primaryKey().$defaultFn(() => randomUUIDv7())` from `node:crypto`, which Drizzle runs and raw SQL does not, and `schemaProblems` lists what the conventions test will want.

## The driver

`postgres` (postgres-js) ^4 for `/db`, in apps and services alike. ^3.4 is still accepted while a server moves, but it ends the process when a connection drops while a transaction is running a query.

**A service still on `pg` moves to postgres-js when it adopts the kit.** Until then its pool has an `error` listener, `pool.on('error', (error) => console.warn(`[db] an idle connection dropped: ${error.message}`))`: `pg` emits an idle connection's error there, and Node ends a process that doesn't listen, so a Postgres restart would crash it. Never hold an advisory lock on a pool connection: take it with `/lock`'s `holdPostgresLock` on a `pg.Client` of its own (boot.md, "One process per database").

**Both the db and server packages depend on the kit, so npm hoists it to the root, and what its entries import must be there too.** When something else holds an older `zod` at the root (Expo does), npm nests the auth packages under `server/`, and the server fails at import with "Cannot find package '@cubicecho/better-auth-oidc-pairing'". Make `zod` 4 a root dependency beside `drizzle-orm`, and check that `server/node_modules` is empty.
