# Columns

`@cubicecho/server-kit/columns` has the Drizzle columns that keep a table to the conventions: a UUIDv7 id, moments with a time zone, and a table limited to one row.

```ts
import { id, moment, singleton, singletonRules, timestamps } from '@cubicecho/server-kit/columns';
import { integer, pgTable, text } from 'drizzle-orm/pg-core';

export const todos = pgTable('todos', {
  id: id(),
  title: text('title').notNull(),
  completedAt: moment('completed_at'),
  ...timestamps(),
});

export const instanceSettings = pgTable(
  'instance_settings',
  { id: id(), singleton: singleton(), runLimit: integer('run_limit').notNull().default(2) },
  (table) => singletonRules('instance_settings', table.singleton),
);
```

- `id()` defaults to the database's `uuidv7()`, which needs Postgres 18 or PGlite 0.5.
- An upsert of a singleton targets `table.singleton`, never `table.id`.
- A join table has no `id()`. Its primary key is its foreign keys.
