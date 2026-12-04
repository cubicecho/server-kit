# MCP

`@cubicecho/server-kit/mcp` has what every MCP door over a drizzle-graphql schema shares: how the caller is read, and the options that keep the listing small. It needs `@cubicecho/graphql-mcp`, an optional peer. It also has what a stateless door written on the MCP SDK needs to ask a client questions and take its cancels; that part needs `@modelcontextprotocol/sdk`, an optional peer, instead.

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

## A stateless door that asks questions

A stateless `/mcp` builds a fresh server for every POST, so a client's answer to a question (`elicitation/create`) and its `notifications/cancelled` each arrive on a request of their own. `McpQuestions` and `McpCalls` live as long as the door, and match them to the call that is waiting.

```ts
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { isJsonRpcResponse, McpCalls, McpQuestions, refuseJsonRpc } from '@cubicecho/server-kit/mcp';

const questions = new McpQuestions();
const calls = new McpCalls();

// In the tools/call handler, for a caller of scope `keyId`:
const call = calls.start(keyId, extra.requestId);
const signal = AbortSignal.any([extra.signal, call.signal]);
questions.follow(runId, (id, params) => {
  void transport.send({ jsonrpc: '2.0', id, method: 'elicitation/create', params }, { relatedRequestId: extra.requestId });
}, signal);
const answer = await questions.ask(runId, keyId, params, signal);
call.end();

server.setNotificationHandler(CancelledNotificationSchema, ({ params }) => calls.cancel(keyId, params.requestId));

router.post('/', async (request, response) => {
  const isAnswer = isJsonRpcResponse(request.body) && questions.answer(keyId, request.body);
  if (isAnswer) {
    response.status(HttpStatus.Accepted).end();
    return;
  }
  // …a fresh server and transport for the request.
});
router.all('/', (_request, response) => refuseJsonRpc(response, HttpStatus.MethodNotAllowed, 'POST each request.'));
```

- `isJsonRpcResponse(body)` is the SDK's result or error response, and narrows the body to `JSONRPCResponse`, which `answer(scope, body)` takes.
- `ask(askerId, scope, question, signal)` waits for the answer. A question asked before anyone follows the asker is sent when one does, so a task's `tasks/result` can pick it up later.
- An answer is taken only within the scope it was asked in, so one key can't answer another's question. An error, a malformed result or an aborted signal is the `declined` answer.
- `isAsking(askerId)` says whether one of its questions is open: a task's status is `input_required` then.
- A question is the SDK's `ElicitRequest['params']` (exported as `Question`), and an answer its `ElicitResult`, read with `ElicitResultSchema`. An answer that doesn't parse is `{ action: 'decline' }`.
- `McpCalls` reads a request id within its scope, as clients number their own requests. `end()` forgets the call; a cancel without an id reaches nothing.
- `refuseJsonRpc(response, status, message)` answers in JSON-RPC's error envelope (`JSON_RPC_REFUSED`, id null) before an MCP server reads the request: a missing key, a GET or DELETE on a stateless door.
