# MCP

`@cubicecho/server-kit/mcp` has what every MCP door over a drizzle-graphql schema shares: how the caller is read, and the options that keep the listing small. It needs `@cubicecho/graphql-mcp`, an optional peer.

```ts
import { createHttpHandler } from '@cubicecho/graphql-mcp';
import { HTTP_DEFAULTS } from '@cubicecho/server-kit/http';
import { contextFromRequest, toolOptions } from '@cubicecho/server-kit/mcp';
import express from 'express';

const mcp = createHttpHandler({
  ...toolOptions({ hints: { tasks: 'Every task. Run one with `run_task`.' } }),
  schema,
  name: 'my-service',
  version: version(),
  contextFromRequest: contextFromRequest(contextFor),
  include: TOOLS,
});
app.all('/mcp', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), mcp);
```

```ts
import { checkMcpBudget } from '@cubicecho/server-kit/testing';

checkMcpBudget(async () => (await client.listTools()).tools);
```

- Serve the permissioned schema. `include` says what an agent is told about, and only permissions say what it can reach.
- `contextFromRequest` takes the context factory /graphql uses, so a key or a session means the same on both doors.
- `toolOptions` selects one level, allows an explicit null on writes only, drops filters and orders on other tables, and reads read-only and destructive hints from the create, update and delete prefixes. An option written after the spread replaces it.
- `hints` are keyed by the MCP name (`create_task`), and `include` by the field (`Mutation.createTask`).
- `mcpEndpoint(names, { endpoint, version, description, auth? })` is the door's AI Catalog entry and Server Card, named by `discoveryNames` from `/discovery` (09-discovery.md). It needs `@cubicecho/mcp-discovery`, an optional peer.
- `checkMcpBudget` holds one tool to `MCP_DEFAULTS.maxToolSchemaChars` and the listing to `maxToolListChars`. List through a real client, as an agent would.
