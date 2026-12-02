# Discovery on the LAN

How a server says what it serves and announces itself on the network: its GraphQL API in `/.well-known/graphql-services.json` and as `_graphql._tcp`, and its MCP door in the AI Catalog and as `_mcp._tcp`. A server that looks for others on the network (symphony's upstreams, ai-router's MCP servers) does that itself; the end of this file says how.

**Contents:** [What the kit does and the libraries do](#what-the-kit-does-and-the-libraries-do) · [discovery/endpoints.ts](#discoveryendpointsts) ·
[Serving the documents](#serving-the-documents) · [Announcing](#announcing) · [The switches](#the-switches) ·
[Looking for others](#looking-for-others) · [Docker](#docker) · [Testing it](#testing-it)

## What the kit does and the libraries do

Three libraries do the work, and the kit only names things the way every cubicecho server names them:

| Package | Does |
|---|---|
| `@cubicecho/discovery-core` | Serving and fetching the documents, and the one mDNS responder a process shares. Never imported by a server |
| `@cubicecho/graphql-mdns-discovery` | The GraphQL services document and `_graphql._tcp` |
| `@cubicecho/mcp-discovery` | MCP Server Cards, the AI Catalog and `_mcp._tcp` |

| Kit export | Entry | Builds |
|---|---|---|
| `discoveryNames({ app, title })` | `/discovery` | Every name the server advertises under: `AI Router on nas`, `io.github.cubicecho.ai-router.nas/<endpoint>`, `urn:air` publisher `nas.ai-router`, the GitHub link |
| `graphqlEndpoint(names, …)` | `/discovery` | The server's entry in its GraphQL services document |
| `mcpEndpoint(names, …)` | `/mcp` | Its MCP door's AI Catalog entry and Server Card |
| `createLanAdvertiser(…)` | `/discovery` | One `sync()` and one `close()` for both announcements |

**Install** `@cubicecho/graphql-mdns-discovery` for `/discovery`, `@cubicecho/mcp-discovery` too when the server has `/mcp`, and `bonjour-service` when it announces or looks. A server without an MCP door never loads mcp-discovery: the advertiser imports it only when given an `mcpPath`. `bonjour-service` is loaded on the first announcement.

**One copy of discovery-core.** Both libraries depend on it. Its errors are `instanceof`-checked across the two, and its responder is one per copy: two copies are two responders, and stopping one sends a goodbye that takes the other's address records with it. `npm ls @cubicecho/discovery-core` shows one version, deduped.

## discovery/endpoints.ts

```ts
import { discoveryNames, graphqlEndpoint } from '@cubicecho/server-kit/discovery';
import { mcpEndpoint } from '@cubicecho/server-kit/mcp';
import { version } from '../core/config.ts';

/** Every name the server advertises under. Read once: the hostname doesn't change. */
export const names = discoveryNames({ app: 'ai-router', title: 'AI Router' });

/** The GraphQL API, in /.well-known/graphql-services.json. */
export const graphqlApi = graphqlEndpoint(names, {
  version: version(),
  auth: 'Bearer <session token, or a user key>',
});

/** The MCP door, in the AI Catalog. */
export const mcpDoor = mcpEndpoint(names, {
  endpoint: 'agents',
  version: version(),
  description: "Agents as MCP tools: one per agent a workspace key's workspace may run.",
  auth: 'Bearer <workspace key>: an air_… key from a workspace in the router',
});
```

- **`app` is the repository's name** and `title` what people call it. Both go into names other machines keep, so neither changes once a server has shipped.
- **`endpoint` is the door's stable name**, the last part of its card name and `urn:air` id. Never a path, a port or a version.
- **What's public names no data.** The documents are served to anyone, so a description says what kind of thing the door is, never which agents or tables are behind it. `auth` says what goes in the header; the value is never in any document.
- `graphqlEndpoint`'s `fields` adds what only this server has, per request: its subscriptions (`{ url: `${origin.replace(/^http/, 'ws')}/graphql`, protocol: 'graphql-ws' }`), or a `schemaUrl`. It wins over the rest.
- A server with several MCP doors or a door per record (mcp-router) builds its catalog entries itself, with `names.serviceName(endpoint)` and `names.publisher` so they read the same.

## Serving the documents

In `createApp`, at the root and before any auth guard or the static handler:

```ts
import { graphqlDiscoveryMiddleware } from '@cubicecho/graphql-mdns-discovery';
import { discoveryMiddleware } from '@cubicecho/mcp-discovery';

app.use(graphqlDiscoveryMiddleware(() => [graphqlApi]));
app.use(discoveryMiddleware(() => [mcpDoor]));
```

- **Served whether or not the server announces.** They are public and cost nothing, and a client that was given the address reads them without mDNS.
- Each answers only its own paths and passes everything else on, in either order.
- The URLs in them come from the request's `Host`, so a client on the LAN is told LAN addresses. Behind a proxy that ends TLS, the origin reads as `http`: return paths instead (the library's serving.md).

## Announcing

In index.ts, after the app is built:

```ts
import { createLanAdvertiser } from '@cubicecho/server-kit/discovery';
import { names } from './discovery/endpoints.ts';

const advertiser = createLanAdvertiser({
  isWanted: mdnsAdvertise,
  options: () => ({ name: names.instance, port: port(), mcpPath: '/mcp' }),
  log: (message) => console.log(`[discovery] ${message}`),
});
const server = app.listen(port(), LISTEN_HOST, () => {
  // After listen, so a watcher that finds the announcement can already read the documents.
  void advertiser.sync();
});
stopOnSignals(server, {
  // First, so the goodbye goes out while the server still answers.
  before: () => advertiser.close(),
  after: closeDatabase,
});
```

- **`_graphql._tcp` always, `_mcp._tcp` with an `mcpPath`,** under one instance name and port. `graphqlPath` is `/graphql` unless given.
- **One that fails is logged and the server carries on.** The name taken, multicast blocked: discovery is never a reason not to serve. The next `sync()` tries again.
- **`options` is read when an announcement starts**, so a changed port takes effect on the next one.
- Listen on the LAN (`0.0.0.0`), not only localhost, or what is announced can't be reached.

## The switches

The kit reads no environment. Whether the server announces is the server's own switch, passed as `isWanted`, wherever it keeps it: an env flag read in core/config.ts, a row in its settings table, a constant.

- **Off unless the server turns it on.** mDNS needs the host's network (Docker below), and a server that is never looked for has no reason to multicast.
- **It is read on every `sync()`.** A switch the server keeps in its database calls `advertiser.sync()` after saving it, and the announcement starts or stops without a restart.
- **Announcing and looking are two switches.** One says the server may be found, the other that it trusts the network enough to suggest what it finds.

## Looking for others

What a server does with what it finds is its own: the kit has no part in it. Use the libraries' watchers, `watchGraphqlServices` from `@cubicecho/graphql-mdns-discovery/mdns` and `watchServers` from `@cubicecho/mcp-discovery/mdns`:

- Import them with `await import(…)` behind the server's own switch, so a server that doesn't look never loads them.
- Skip `names.instance`: a server that announces sees itself.
- **A found server is a suggestion.** Anything on the network can announce. A person adds it, or the server's own rule allows it, never the name alone.
- Stop the watch in `stopOnSignals`'s `before`, beside `advertiser.close()`.

## Docker

Docker's default bridge network drops multicast. A container that announces or looks runs with `network_mode: host`, and the switch stays off in any compose file that doesn't.

## Testing it

- **The documents**, in `http/app.test.ts` (testing.md): the services document lists `names.serviceName('graphql')` with the request's origin, and the card names no data and holds no secret. Read the card through the catalog's `url`.
- **The announcement**, without multicast: `createLanAdvertiser`'s `announce` takes a function per type, which a test records. Real multicast is the libraries' to test, and is skipped when `CI=true`.
