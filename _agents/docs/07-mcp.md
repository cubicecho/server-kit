# MCP

`@cubicecho/server-kit/mcp` has what every MCP door over a drizzle-graphql schema shares: how the caller is read, and the options that keep the listing small. Those are for `@cubicecho/graphql-mcp`, an optional peer, but the entry only names its types and never loads it, so a door without it imports the rest freely. For a door written by hand it re-exports `@cubicecho/mcp-host` (`createMcpServer`, `createMcpHttpHandler`, `currentNodeRequest`, `isKeylessDiscover`, `MODERN_PROTOCOL_VERSION`, `SUPPORTED_PROTOCOL_VERSIONS`, and the `McpExtension`, `HostRequestContext`, `McpHostHandler`, `McpServerFactory`, `McpServer`, `NodeRequest`, `NodeResponse`, `CallToolResult` and `ContentBlock` types), and has what a stateless door needs to ask a 2025-era client questions and take its cancels. That part needs `@cubicecho/mcp-host`, an optional peer.

- [A hand-written door](#a-hand-written-door)
- [A stateless door that asks 2025-era clients questions](#a-stateless-door-that-asks-2025-era-clients-questions)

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
- `contextFromRequest` takes the context factory /graphql uses, so a key or a session means the same on both doors. Its optional second argument, `{ authMode, owner }`, wraps the factory with `ownerWhenKeyless` (12-auth-mode.md), so in `off` a call with no credential acts as the owner.
- `toolOptions` selects one level, allows an explicit null on writes only, drops filters and orders on other tables, and reads read-only and destructive hints from the create, update and delete prefixes. An option written after the spread replaces it.
- An interface return selects its own fields, plus an inline fragment per implementation for the fields that implementation adds (graphql-mcp 4.2). Past 8 implementations (graphql-mcp's `TOOL_DEFAULTS.maxImplementations`) it selects its own fields only: what the implementations add is missing from the answer without an error, and the tool's description says so.
- `hints` are keyed by the MCP name (`create_task`), and `include` by the field (`Mutation.createTask`).
- The door answers `initialize`, `tools/list` and `server/discover` (MCP 2026-07-28) without reading `contextFromRequest`: graphql-mcp reads it only when a tool is called. So a context factory that refuses a missing key does not stop a keyless client from connecting and listing every tool, which, generated from the schema, names every table and field. Put `createMcpGate` in front (below): the 2026-07-28 spec expects a protected server to answer any request without a token with a 401. `server/discover` is how a client that found the door on the LAN (09-discovery.md) learns what it is: its protocol versions, capabilities and name. `toolsFor` and `serverFor` read the context first, so with either the factory gives a caller without a key an anonymous context, not an error.

```ts
import { createMcpGate } from '@cubicecho/server-kit/mcp';

const gate = createMcpGate({
  authMode,
  isAnnouncing: () => announcing(),
  isCaller: async (headers, ip) => (await contextFor(headers, ip)).userId !== null,
  message: 'Send Authorization: Bearer notes_….',
  challenge: MCP_CHALLENGE,
});
app.all('/mcp', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), gate, mcp);
```

```ts
// When the door needs who passed, not only that it did: resolveCaller attaches the caller to the request.
const gate = createMcpGate({
  authMode,
  isAnnouncing: () => announcing(),
  resolveCaller: verifyApiKey, // (headers, ip) => Promise<ApiKey | null>
  message: 'Send Authorization: Bearer notes_….',
  challenge: MCP_CHALLENGE,
});
// Downstream reads the caller off the request, without verifying the key a second time:
const key = mcpCaller<ApiKey>(request);
```

- `createMcpGate({ authMode, isAnnouncing, isCaller, resolveCaller, message, challenge?, cookiePrefix?, isCredentialed?, log? })` guards every request, whatever its method: POSTs (notifications and batches too), GET and DELETE. The check is `isCaller`, `resolveCaller`, or exactly one of them — carrying both or neither throws. `isCaller(headers, ip)` answers whether a credential is a valid caller's. `resolveCaller(headers, ip)` resolves it to the caller itself — the API key's record, say — or null, and the gate attaches the value to the request as `mcpCaller`, which `mcpCaller<T>(request)` reads typed, so a door that needs who passed verifies the key once. Both run on every credentialed request that is not already open, so keep them a key lookup. In `secure` and `trusted` a request passes only with a credential the check says is valid; in `trusted` a keyless `server/discover` (`isKeylessDiscover`) also passes while `isAnnouncing()` (the same switch as `createLanAdvertiser`'s `isWanted`), and the check never runs. In `off` everything passes, except a `server/discover` with a credential the check refuses. The rest get a 401 with `refuseJsonRpc` and the challenge, which it never sends in `off`. `cookiePrefix` is the app's better-auth cookie prefix, for the default `isCredentialed` (`hasCredential`, 12-auth-mode.md). Its answers carry the request's id (null for a notification, a batch, a GET or a DELETE). When the check (or the keyless check) throws, it logs an `error`, `[mcp] the credential check failed`, with the cause in `fields.error`, and answers a 500 in the same envelope (`JSON_RPC_INTERNAL_ERROR`), never Express's HTML page.
- `createDiscoverGate` and `DiscoverGateOptions` are the deprecated names of `createMcpGate` and `McpGateOptions`, from when the gate guarded only `server/discover`. They are the same function and type, so a server that still uses them is guarded everywhere too.
- `isKeylessDiscover(req)` is mcp-host's, re-exported: true for a single POSTed `server/discover` that mcp-host's `isLegacyRequest` puts on the 2026-07-28 path. It does not look at credentials: in `trusted` while announcing, the answer is the same with or without one. A hand-written key check lets a request through keylessly in `off`, and otherwise only when `authMode === AuthMode.Trusted && announcing() && (await isKeylessDiscover(request))`.
- `checkMcpBudget` holds one tool to `MCP_DEFAULTS.maxToolSchemaChars` and the listing to `maxToolListChars`. List through a real client, as an agent would.

## A hand-written door

```ts
import { contextFromRequest, createMcpHttpHandler, createMcpServer } from '@cubicecho/server-kit/mcp';
import { inputRequired } from '@cubicecho/mcp-host';

const mcp = createMcpHttpHandler(
  createMcpServer({
    name: 'agents',
    version: version(),
    register(server, request) {
      // request.era is 'modern' or 'legacy'; request.nodeRequest is the Express request on the Node face.
      server.registerTool('run', { inputSchema }, async (args, ctx) => {
        const answer = ctx.mcpReq.inputResponses?.name;
        if (answer === undefined) {
          return inputRequired({ inputRequests: { name: inputRequired.elicit(QUESTION) } });
        }
        return run(args, answer);
      });
    },
  }),
);
app.all('/mcp', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), mcp);
```

- A 2026-07-28 client is asked in-band, with `inputRequired`, and retries the call with its answers. It cancels by ending the request, which aborts `ctx.mcpReq.signal`.
- A 2025-era client is served statelessly by default (`legacy: 'stateless'`), with no stream to ask it on. A door that asks 2025-era clients questions keeps its own per-POST transport for them, as below.

## A stateless door that asks 2025-era clients questions

A stateless `/mcp` builds a fresh server for every POST, so a 2025-era client's answer to a question (`elicitation/create`) and its `notifications/cancelled` each arrive on a request of their own. `McpQuestions` and `McpCalls` live as long as the door, and match them to the call that is waiting.

```ts
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { HttpStatus } from '@cubicecho/server-kit/http';
import { isJsonRpcResponse, McpCalls, McpQuestions, type McpServer, refuseJsonRpc } from '@cubicecho/server-kit/mcp';

const questions = new McpQuestions();
const calls = new McpCalls();

// In a tool, for a caller of scope `keyId`:
const call = calls.start(keyId, ctx.mcpReq.id);
const signal = AbortSignal.any([ctx.mcpReq.signal, call.signal]);
questions.follow(runId, (id, params) => {
  void transport.send({ jsonrpc: '2.0', id, method: 'elicitation/create', params }, { relatedRequestId: ctx.mcpReq.id });
}, signal);
const answer = await questions.ask(runId, keyId, params, signal);
call.end();

server.server.setNotificationHandler('notifications/cancelled', ({ params }) => calls.cancel(keyId, params.requestId));

router.post('/', async (request, response) => {
  const isAnswer = isJsonRpcResponse(request.body) && questions.answer(keyId, request.body);
  if (isAnswer) {
    response.status(HttpStatus.Accepted).end();
    return;
  }
  // …a fresh server and NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined }) for the request.
});
router.all('/', (_request, response) => refuseJsonRpc(response, HttpStatus.MethodNotAllowed, 'POST each request.'));
```

- `isJsonRpcResponse(body)` is a JSON-RPC result or error response, and narrows the body to `JSONRPCResponse`, which `answer(scope, body)` takes.
- `ask(askerId, scope, question, signal)` waits for the answer. A question asked before anyone follows the asker is sent when one does, so a task's `tasks/result` can pick it up later. A `send` that throws rejects that question's `ask` with what it threw, and the question is no longer open; the other questions are still sent.
- An answer is taken only within the scope it was asked in, so one key can't answer another's question. An error, a malformed result or an aborted signal is the `declined` answer.
- `isAsking(askerId)` says whether one of its questions is open: a task's status is `input_required` then.
- A question is the spec's `ElicitRequest['params']` (exported as `Question`), and an answer its `ElicitResult`, checked against the spec's schema. An answer that doesn't parse is `{ action: 'decline' }`.
- `McpCalls` reads a request id within its scope, as clients number their own requests. `end()` forgets the call; a cancel without an id reaches nothing. Calls that share a scope and an id can't be told apart, so a cancel aborts all of them: two clients on one key both number from 1, so scope calls by the client's `Mcp-Session-Id` where it sends one, and by the key only where it doesn't.
- `refuseJsonRpc(response, status, message, challenge?, id?)` answers in JSON-RPC's error envelope (`JSON_RPC_REFUSED`) before an MCP server reads the request: a missing key, a GET or DELETE on a stateless door. Pass the request's `id`, which `jsonRpcIdOf(req.body)` reads (a string or a number, otherwise null), so the client can match the answer; left out, it is null. With a `challenge` (`{ resourceMetadata, scopes? }`, 06-http.md) it also sends `WWW-Authenticate: Bearer resource_metadata="…"`, from which an MCP client finds the door's protected-resource metadata and starts OAuth: pass it on the 401 for a missing credential.
- `isDiscoverRequest(body)` is true for a single `server/discover` request. A key check lets it through keylessly in the `off` auth mode, and in `trusted` while the server announces (`isKeylessDiscover`, above), so a client that found the door on the LAN can ask what it is before it holds a key; in `secure` it needs the key like any request. The answer is what the server declares (versions, capabilities, name, `instructions`), so keep anything private out of those.

Only `createMcpHttpHandler` answers `server/discover`: the SDK installs its handler on the servers that handler builds, and a hand-built `McpServer` behind a `NodeStreamableHTTPServerTransport` refuses the 2026-07-28 version header with a 400. So a door with its own per-POST transport serves only 2025-era requests on it, and sends every other request to `createMcpHttpHandler` (with `legacy: 'reject'`, since it doesn't serve that era), behind the key check:

```ts
import { isLegacyRequest, LegacyServing } from '@cubicecho/mcp-host';
import { AuthMode } from '@cubicecho/server-kit/auth-mode';
import { protectedResourceMetadataUrl, toHeaders } from '@cubicecho/server-kit/http';
import { createMcpHttpHandler, createMcpServer, isKeylessDiscover, refuseJsonRpc } from '@cubicecho/server-kit/mcp';

const modern = createMcpHttpHandler(
  createMcpServer({ name: 'agents', version: version(), capabilities: { tools: {} }, register }),
  { legacy: LegacyServing.Reject },
);
// The door's protected-resource metadata, which mountProtectedResourceMetadata serves (06-http.md).
const MCP_CHALLENGE = { resourceMetadata: protectedResourceMetadataUrl(`${serverUrl()}/mcp`), scopes: ['agents'] };

router.post('/', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), async (request, response) => {
  const isKeyless = authMode === AuthMode.Trusted && announcing() && (await isKeylessDiscover(request));
  const isAllowed = keyOf(request) !== undefined || isKeyless;
  if (isAllowed === false) {
    refuseJsonRpc(response, HttpStatus.Unauthorized, 'Send a workspace key.', MCP_CHALLENGE);
    return;
  }
  const headers = toHeaders(request.headers);
  const asked = new Request(new URL(request.originalUrl, 'http://door'), { method: request.method, headers });
  if (await isLegacyRequest(asked, request.body)) {
    // …the answers, then a fresh server and NodeStreamableHTTPServerTransport, as above.
    return;
  }
  await modern(request, response);
});
```

- The check runs after `express.json()`, in the route: one in a `router.use` ahead of the body parser sees no body, so it never finds `server/discover`.
- `isLegacyRequest` takes a web `Request` and the parsed body; a request it calls modern goes to `createMcpHttpHandler` even when it is malformed, since that handler owns those error answers.
- The door's factory (`register`, or `serverFor(caller)`) runs for the key-less `server/discover` too, so it must not assume a caller. A factory that registers tools only for a caller declares `capabilities` itself, as above, or `server/discover` says the door has no tools.
