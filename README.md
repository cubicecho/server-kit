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

## Documentation

- [llms.txt](https://cdn.jsdelivr.net/npm/@cubicecho/server-kit/llms.txt)
- [Pages](https://github.com/cubicecho/server-kit/tree/main/_agents/docs)
- [Changelog](https://github.com/cubicecho/server-kit/blob/main/CHANGELOG.md)

## License

MIT
