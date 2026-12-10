# The MCP door

How a server opens `/mcp` beside `/graphql` with `/mcp` from the kit and `@cubicecho/graphql-mcp`, and what bounds it.

**Contents:** [mcp/endpoint.ts](#mcpendpointts) · [Mounting it](#mounting-it) · [The 401 and protected-resource metadata](#the-401-and-protected-resource-metadata) · [Limits on this door](#limits-on-this-door) ·
[Budgets and hygiene](#budgets-and-hygiene) · [Both protocol eras](#both-protocol-eras) ·
[A stateless door on the SDK](#a-stateless-door-on-the-sdk)

Standard in services; optional in apps (an app may expose a read-only `/mcp`). **One schema instance, two doors.** Permissions live on the schema (graphql-casl, the `cubicecho-backend` skill's permissions.md), so they hold for both. The MCP tool list only decides what an agent is *told about*, not what it can *reach*.

## mcp/endpoint.ts

```ts
import { createHttpHandler, type McpHttpHandler } from '@cubicecho/graphql-mcp';
import { contextFromRequest, toolOptions } from '@cubicecho/server-kit/mcp';
import type { GraphQLSchema } from 'graphql';
import pkg from '../../package.json' with { type: 'json' };
import type { ContextFactory } from '../core/context.ts';

/** What an agent is offered. A listing, not a lock (permissions.ts is the lock). */
export const TOOLS = [
  'Query.tasks', 'Query.runs', 'Query.runEvents',
  'Mutation.createTask', 'Mutation.updateTaskSingle', 'Mutation.deleteTaskSingle', 'Mutation.runTask',
];

/** Orientation for generated fields, which only describe themselves as "the `tasks` query". Keyed by tool name. */
const HINTS: Record<string, string> = {
  tasks: 'Every task: its prompt, model and whether it is enabled. Filter any column: `where: { name: { eq: "x" } }`.',
  create_task: 'Adds a task. It will not fire until it has a trigger. Call `run_task` to run it now.',
};

/**
 * Builds the MCP handler over the permissioned schema.
 *
 * @param schema - The same instance /graphql serves.
 * @param contextFor - The context factory /graphql uses, so identity matches.
 * @returns An Express-compatible handler with `close()`.
 */
export function createMcpHandler(schema: GraphQLSchema, contextFor: ContextFactory): McpHttpHandler {
  return createHttpHandler({
    ...toolOptions({ hints: HINTS }),
    schema,
    name: '<service>',
    version: pkg.version,
    contextFromRequest: contextFromRequest(contextFor),
    include: TOOLS,
    // updateTaskSingle → update_task
    toolName: (field) => snakeCase(field.name.replace(/Single$/, '')),
  });
}
```

- **`contextFromRequest` copies the headers and Express's `req.ip` into the factory `/graphql` uses**, so a key or a session means the same on both doors. Don't write `toHeaders` or `clientIp` again; the kit's `toHeaders` is in `/http`.
- **`toolOptions`** sets `MCP_DEFAULTS.selectionDepth` (1), the read-only and destructive hints from the create, update and delete prefixes, explicit nulls on writes only, and the hints above descriptions. An option written after the spread replaces it.
- **It drops filters and orders on other tables**, to-one ones too. An agent that needs to filter by a related row gets a hand-written field, or filters by the foreign key column.
- A listing still over budget drops rarer column operators too: an `inputField` after the spread that answers for `*Filter` parents and otherwise calls `toolOptions(...).inputField` (ai-router's `admin/server.ts`).
- **The rename order:** the driver filters by `include` *before* it renames, so `include` names GraphQL fields (`Mutation.createTask`) while `hints` and clients see the tool name (`create_task`).
- Where an option of your own is still needed, use graphql-mcp's vocabularies (`MutationHints`, `NullBranches`, `OperationKind`), not bare strings.
- `TOOLS` and `HINTS` say what the door offers, so they are code, not settings, and stay here.
- `@cubicecho/graphql-mcp` is the server's own dependency, in the range the kit names.

## Mounting it

`app.all('/mcp', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), handler)`, before the static handler (boot.md, "In a service").

- **`app.all`, not `app.post`:** clients also send GET and DELETE to the same path, and with `post` those get an Express HTML 404.
- The same body cap as `/graphql`, never a bare `express.json()`. On plain `node:http`, parse the body yourself with the same cap.
- Close it (`await handler.close()`) in `stopOnSignals`'s `after`, before the pool.
- **Put `createMcpGate` between `express.json()` and the handler.** graphql-mcp reads `contextFromRequest` only when a tool is called, so without it the door answers `initialize`, `tools/list` and `server/discover` for anyone, and the tool list, generated from the schema, names every table and field. The gate refuses every request without a valid key with a 401 and the challenge, in `secure` and `trusted` alike (GET and DELETE too); in `trusted` a keyless `server/discover` is answered while the server announces, and in `off` everything passes ([auth-modes.md](auth-modes.md), "The MCP gate"). It is the 401 the 2026-07-28 spec expects of a protected server. `createDiscoverGate` is its old, deprecated name. When the door needs who passed, not only that it did, pass `resolveCaller` instead of `isCaller` — exactly one of the two: it resolves the credential to the caller, the gate attaches it to the request, and `mcpCaller<T>(request)` reads it downstream, so the key is verified once. With `toolsFor` or `serverFor` the context is read first, so the factory gives a caller without a key an anonymous context, never an error.
- In the `off` auth mode, the context factory is wrapped with `ownerWhenKeyless`, so a call without a credential acts as the owner ([auth-modes.md](auth-modes.md), "The off mode"). The door serves no discovery document; it is announced as `_mcp._tcp` (discovery.md). Its OAuth protected-resource metadata is served apart, below.

## The 401 and protected-resource metadata

A server is an OAuth protected resource (RFC 9728, MCP's authorization spec). An MCP client that is refused reads `WWW-Authenticate: Bearer resource_metadata="…"`, fetches that document, and starts OAuth with the authorization server it names. Without the header it tries `/.well-known/oauth-protected-resource/mcp`, then `/.well-known/oauth-protected-resource`. Serve both, from `/http`:

```ts
mountProtectedResourceMetadata(app, { serverUrl: serverUrl(), scopes: [SCOPE], authorizationServers: pairedIssuers });
const MCP_CHALLENGE = { resourceMetadata: protectedResourceMetadataUrl(`${serverUrl()}/mcp`), scopes: [SCOPE] };
// in a key check in front of the door:
refuseJsonRpc(response, HttpStatus.Unauthorized, `Send Authorization: Bearer ${API_KEY_PREFIX}….`, MCP_CHALLENGE);
```

- **`authorizationServers` is the app's getter**, read at each request: the paired OIDC provider's issuer from `sso_providers` (sso.md), `[]` before pairing, when the document leaves `authorization_servers` out. The kit reads no app state.
- **One scope per server**, its name (`SCOPE = 'notes'`), named once in its defaults. Mapping scopes onto permissions comes later.
- **Mount it before the static handler**, beside `mountAuthRedirects`. It serves the root document and one for each of `/mcp` and `/graphql`, whose `resource` is the door's URL, as RFC 9728 checks.
- **Nothing in it names tenant data**, a bucket or a user: it is public.
- **The 401 for `/graphql`** carries the same header with `refuseUnauthorized(res, challenge, body)`, or `bearerChallenge(challenge)` in a Yoga error's `extensions.http.headers`. An anonymous call that reaches the permission layer is not a 401, so add it only where the server refuses before GraphQL runs.
- **Keep it in one place in `createApp`**, so a server in the `off` auth mode leaves all of it out ([auth-modes.md](auth-modes.md)).

## Limits on this door

`/mcp` executes against the schema directly, not through Yoga, so `useOperationLimits` never sees an MCP call. What bounds it instead:

- drizzle-graphql's `limits` live in the resolvers, so `OPERATION_LIMIT_DEFAULTS.defaultPageSize` and `maxPageSize` hold here as on `/graphql`.
- graphql-mcp builds each tool's selection itself, and `selectionDepth` keeps it shallow. An agent can't send its own document, so there is no depth or alias attack.
- An interface return selects its own fields, plus an inline fragment per implementation for the fields that implementation adds (graphql-mcp 4.2). Past 8 implementations (graphql-mcp's `TOOL_DEFAULTS.maxImplementations`) it selects its own fields only: what the implementations add is missing from the answer without an error, and the tool's description says so. Give a wide interface a hand-written field or a narrower tool.
- `HTTP_DEFAULTS.bodyLimit`, above.

**Don't raise `selectionDepth` to make up for a missing field**: add a hand-written field or a narrower tool. The exception is a derived field that is an object, such as ethos's `Habit.current`: depth 1 drops it, so ethos passes 2, as a member of its own override group with that reason.

## Budgets and hygiene

- **Size budgets:** one tool's entry is at most `MCP_DEFAULTS.maxToolSchemaChars` (40,000), the whole `tools/list` at most `maxToolListChars` (250,000). A test holds both through a real client: `checkMcpBudget(async () => (await client.listTools()).tools)` (testing.md). Prune with `include`, `inputField` and `selectionDepth` rather than changing the GraphQL schema. Raising a budget needs a reason in the commit message; override it as the second argument of `mcpProblems`, never by copying `MCP_DEFAULTS`.
- **Every hand-written field has a GraphQL `description`.** It *is* the tool documentation. Prose that mentions another tool uses its MCP name (`run_task`).
- Anything an agent can't subscribe to needs a snapshot query (`runEvents` as a query that returns the events so far).
- Leave download-shaped fields (exports, blobs) out of `include`.
- **Leave out every field that answers with a credential or changes how people sign in**: `exclude: ['Query.getSession', 'Query.listSessions']`, and none of `ssoSetup`, `pairSso`, `unpairSso` or the sign-in operations in `include`.
- Agents authenticate with an API key as `Authorization: Bearer <prefix>…` (auth.md), which `contextFromRequest` hands the context factory with the other headers. `x-api-key` is not read. An anonymous call reaches the permission layer and is refused, exactly as over `/graphql`.
- Lines from this door carry the `[mcp]` tag. Never log keys, or tool arguments that may carry secrets.

## Both protocol eras

The door serves MCP 2026-07-28 clients and 2025-era ones on one URL, through `@cubicecho/mcp-host` underneath graphql-mcp. The server writes nothing for it.

- **Never write a protocol date.** A client reads the versions the door speaks from its `server/discover` answer, which mcp-host fills; a test that needs one names `MODERN_PROTOCOL_VERSION` or `SUPPORTED_PROTOCOL_VERSIONS` from `/mcp`.
- **Tests connect on both eras**: `for (const [era, connect] of await bothEras())` from `@cubicecho/server-kit/testing` ([testing.md](testing.md), "The MCP door on both eras"), then `connect(handler, { headers })`, or a v2 `Client` with `versionNegotiation: { mode: 'auto' }` and `{ mode: 'legacy' }` over a real port where `req.ip` matters. `checkMcpBudget` takes either client's `listTools()`.
- **Behaviour outside the core spec is an extension**, graphql-mcp's `extensions` option: an `McpExtension` (`/mcp` re-exports the type) with a reverse-DNS id such as `com.cubicecho/audit`. How to write one is the `cubicecho-mcp` skill.
- **No `@modelcontextprotocol/*` in a server's package.json** unless it keeps its own per-POST transport (below). Types come from the kit's `/mcp` (`McpServer`, `McpServerFactory`, `McpHostHandler`, `NodeRequest`, `NodeResponse`, `CallToolResult`, `ContentBlock`), and from `@cubicecho/mcp-host` for the rest.

## A stateless door on the SDK

A door that is not a generated schema (ai-router's and agent-router's agents door) is written on `@cubicecho/mcp-host`: `createMcpServer` and `createMcpHttpHandler`, which `/mcp` re-exports. It serves 2026-07-28 clients and 2025-era ones on one URL, never naming `@modelcontextprotocol/*` itself.

- **A 2026-07-28 client is asked in-band**: the tool returns `inputRequired(...)` and the client retries with its answers. It cancels by ending its request, which aborts `ctx.mcpReq.signal`. Nothing waits between requests.
- **A 2025-era client on a stateless door** gets `elicitation/create` on the call's stream, and its answer and its cancel arrive on requests of their own, which a fresh server knows nothing of. The kit's `/mcp` has the pieces that match them; the code is in its page, `_agents/docs/07-mcp.md`. mcp-host's default `legacy: 'stateless'` has no stream to ask on, so a door that still asks 2025-era clients keeps its own per-POST transport for them.

- **One `McpQuestions` and one `McpCalls` per door, made where the router is built**, never per request.
- **An answer's scope is the caller's key** (or whatever names who may answer). An answer or a cancel from another scope reaches nothing.
- **A call's scope is the client's connection where there is one**: its `Mcp-Session-Id`, falling back to the key. Clients number their own requests from 1, so two on one key both have a call 3, and `McpCalls` can't tell them apart: a cancel from either aborts both.
- **The POST handler takes an answer before it builds a server**: `isJsonRpcResponse(body) && questions.answer(scope, body)`, then `202`.
- **A question goes out only in a mode the client named** in its elicitation capability; any other is declined without being sent, as the spec says.
- **Refuse before the server reads the request with `refuseJsonRpc`**: no key is a 401, with the door's challenge as its fourth argument (above), and a GET or DELETE on a stateless door is a 405. Pass `jsonRpcIdOf(request.body)` as the fifth, so the client can match the refusal to its request.
- **Let `server/discover` past the key check in `off`, and in `trusted` while announcing**: in `off` a keyless request passes anyway, and in `trusted` the check is `authMode === AuthMode.Trusted && announcing() && (await isKeylessDiscover(request))`, so a client that found the door on the LAN can ask what it is. In `secure` it needs the key ([auth-modes.md](auth-modes.md)). It answers with what the server declares (versions, capabilities, name, `instructions`): keep anything private out of those.
- **Only `createMcpHttpHandler` answers `server/discover`.** The SDK installs that handler only on the servers it builds, and a hand-built `McpServer` behind `NodeStreamableHTTPServerTransport` refuses the 2026-07-28 version header with a 400. A door with its own per-POST transport keeps it for the requests `isLegacyRequest` (from `@cubicecho/mcp-host`) calls legacy, sends the rest to `createMcpHttpHandler` with `legacy: 'reject'`, and puts the `isDiscoverRequest` gate in front of that. The code is in `07-mcp.md`.
- **The gate runs after `express.json()`**, in the route. A check in `router.use` ahead of the body parser sees no body, so it never lets `server/discover` through.
- **The factory runs for a key-less `server/discover`**: `register`, or `serverFor(caller)`, must not assume a caller. One that registers tools only for a caller declares `capabilities: { tools: {} }` itself, or the answer says the door has none.
- This part of `/mcp` needs `@cubicecho/mcp-host` (^1.3), an optional peer the server installs itself; a door on its own per-POST transport also installs `@modelcontextprotocol/node`. `new McpQuestions()` takes nothing: it checks answers against the spec's `ElicitResult`, and declines one that doesn't parse.
