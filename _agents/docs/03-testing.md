# Test checks

`@cubicecho/server-kit/testing` registers Vitest tests that hold an app to the backend standard: its tables, and the Postgres it runs.

Its optional peers are `vitest`, which the entry imports, and `@electric-sql/pglite`, which only `checkPostgresVersion` loads, when its test runs. An app that uses only `checkSchemaConventions` or `checkMcpBudget` need not install PGlite.

```ts
import { resolve } from 'node:path';
import { checkPostgresVersion, checkSchemaConventions } from '@cubicecho/server-kit/testing';
import * as dbSchema from '../../../../db/src/schema.ts';

checkSchemaConventions(dbSchema, {
  derived: { change_log: 'Triggers write it from the other tables.' },
});
checkPostgresVersion({ root: resolve(import.meta.dirname, '../../../..') });
```

- `checkSchemaConventions` checks ids, join tables, time zones and foreign-key indexes, one test per table. `derived` and `legacyIds` excuse a table from the id rule, by SQL name with the reason, and an exception nothing needs fails. A table outside the default schema is named with its schema in front, in the tests and in the exceptions: `legacy.users` for `pgSchema('legacy').table('users', …)`, so one name in two schemas is two tables.
- `checkPostgresVersion` fails unless both compose files and CI run one major, 18 or later, and PGlite is not behind it. PGlite ahead is a `warn` through the `Logger` given as its second argument (11-log.md), or `consoleLogger`. Its test has 30 s, since it starts PGlite, which takes longer than Vitest's 5 s default while other files run.
- It reads `docker-compose.yml`, `docker-compose.dev.yml` (`deployed` and `development` rename them, under `root` unless absolute) and every `.yml` or `.yaml` file directly in `.github/workflows`, a link to one included. `development: false` skips the development file, for a service that has none. A compose file that is missing, or is not a file, is a problem that says which option names it, never a thrown error; a missing workflows folder, or one that is not a folder, is `CI runs no Postgres`.
- An image is an `image:` line, or a `- image:` list item, naming `postgres:<major>` or `pgvector:pg<major>` behind any registry and organisation: `postgres:18-alpine`, `pgvector/pgvector:pg18`, `docker.io/library/postgres:18`, `ghcr.io/acme/postgres:18`.
- `schemaProblems`, `postgresProblems` and `mcpProblems(tools, overrides?)` return the findings for another runner, or for a check of the server's own. `checkMcpBudget` is in 07-mcp.md.
