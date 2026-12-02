<!-- AI agents: read llms.txt and _agents/docs/ for the full, version-matched API. -->

# @cubicecho/server-kit

The server code every cubicecho GraphQL backend shares. Each server used to copy it, and the copies drifted: a fix reached one repo and not the next. It is functions an app calls, not a framework: the app keeps its own schema, auth setup and boot order.

## Install

```sh
npm i @cubicecho/server-kit drizzle-orm@1.0.0-rc.5 postgres@4
```

## Quick start

```ts
import { connectionOptions, DatabaseBootError, prepareDatabase } from '@cubicecho/server-kit/db';
import { drizzle } from 'drizzle-orm/postgres-js';

const url = process.env.DATABASE_URL ?? '';
const isProduction = process.env.NODE_ENV === 'production';
const db = drizzle({ connection: { url, ...connectionOptions(url, isProduction) } });

try {
  await prepareDatabase(db, { url, isProduction });
} catch (error) {
  if (error instanceof DatabaseBootError) {
    console.error(`[db] ${error.message}`);
    process.exit(1);
  }
  throw error;
}
```

It waits for Postgres, creates the database when it is missing, and refuses a server older than 18, with a message that says what to do.

## The agent skill

How a server is built on the kit, written for an agent, is the Markdown in
[`skill/`](https://github.com/cubicecho/server-kit/tree/main/skill): `SKILL.md`, which routes, and one
file per job (boot, tables and ids, auth, SSO, errors and limits, the MCP door, discovery, defaults,
tests, adopting the kit). It ships in the package, so `node_modules/@cubicecho/server-kit/skill/` always
matches the installed version. Put the directory wherever your agent reads skills and keep it whole,
because the files link each other by relative path. No file is over 25 KB, so a skills server can hand
each one over whole.

## Documentation

- [llms.txt](https://cdn.jsdelivr.net/npm/@cubicecho/server-kit/llms.txt)
- [Pages](https://github.com/cubicecho/server-kit/tree/main/_agents/docs)
- [The skill](https://github.com/cubicecho/server-kit/blob/main/skill/SKILL.md)
- [Changelog](https://github.com/cubicecho/server-kit/blob/main/CHANGELOG.md)

## License

MIT
