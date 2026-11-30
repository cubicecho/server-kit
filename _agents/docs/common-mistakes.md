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
