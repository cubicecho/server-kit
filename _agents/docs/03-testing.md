# Test checks

`@cubicecho/server-kit/testing` registers Vitest tests that hold an app to the backend standard: its tables, and the Postgres it runs.

```ts
import { resolve } from 'node:path';
import { checkPostgresVersion, checkSchemaConventions } from '@cubicecho/server-kit/testing';
import * as dbSchema from '../../../../db/src/schema.ts';

checkSchemaConventions(dbSchema, {
  derived: { change_log: 'Triggers write it from the other tables.' },
});
checkPostgresVersion({ root: resolve(import.meta.dirname, '../../../..') });
```

- `checkSchemaConventions` checks ids, join tables, time zones and foreign-key indexes, one test per table. `derived` and `legacyIds` excuse a table from the id rule, by SQL name with the reason, and an exception nothing needs fails.
- `checkPostgresVersion` fails unless both compose files and CI run one major, 18 or later, and PGlite is not behind it. PGlite ahead is a `warn` through the `Logger` given as its second argument (11-log.md), or `consoleLogger`. Its test has 30 s, since it starts PGlite, which takes longer than Vitest's 5 s default while other files run.
- It reads `docker-compose.yml`, `docker-compose.dev.yml` (`deployed` and `development` rename them) and every `.yml` or `.yaml` file directly in `.github/workflows`. `development: false` skips the development file, for a service that has none. A compose file that is missing is a problem that says which option names it, never a thrown error; a missing workflows folder is `CI runs no Postgres`.
- `schemaProblems`, `postgresProblems` and `mcpProblems(tools, overrides?)` return the findings for another runner, or for a check of the server's own. `checkMcpBudget` is in 07-mcp.md.
