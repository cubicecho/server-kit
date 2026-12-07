# Discovery on the LAN

How a server says what it serves and announces itself on the network: its GraphQL API in `/.well-known/graphql-services.json` and as `_graphql._tcp`, its MCP door as `_mcp._tcp`, which a client then asks what it is with `server/discover` (MCP 2026-07-28), and an OpenAI-compatible `/v1`, when it has one, as `_llm._tcp`. A server that looks for others on the network (symphony's upstreams, ai-router's MCP servers) does that itself; the end of this file says how.

**Contents:** [What the kit does and the libraries do](#what-the-kit-does-and-the-libraries-do) · [discovery/endpoints.ts](#discoveryendpointsts) ·
[Serving the services document](#serving-the-services-document) · [server/discover](#serverdiscover) · [Announcing](#announcing) · [The switches](#the-switches) ·
[Looking for others](#looking-for-others) · [Docker](#docker) · [Testing it](#testing-it)

## What the kit does and the libraries do

Four libraries do the work, and the kit only names things the way every cubicecho server names them:

| Package | Does |
|---|---|
| `@cubicecho/discovery-core` (^1.8) | Serving and fetching the GraphQL document, the one mDNS responder a process shares, and `fitInstanceName`, which the kit's instance name goes through. Never imported by a server |
| `@cubicecho/graphql-mdns-discovery` | The GraphQL services document and `_graphql._tcp` |
| `@cubicecho/mcp-discovery` (^0.10) | `_mcp._tcp`, one per endpoint (TXT v2: path, TLS, required header names), and `discoverServer`. No documents |
| `@cubicecho/provider-discovery` (^0.1) | `_llm._tcp` for an OpenAI-compatible endpoint (TXT: path, TLS, API styles, models or agents, required header names); a client reads `GET <path>/models` for what it offers |

| Kit export | Entry | Builds |
|---|---|---|
| `discoveryNames({ app, title })` | `/discovery` | Every name the server advertises under: `AI Router on nas` (one DNS label, through `fitInstanceName`), `io.github.cubicecho.ai-router.nas/<endpoint>`, the GitHub link |
| `graphqlEndpoint(names, …)` | `/discovery` | The server's entry in its GraphQL services document |
| `createLanAdvertiser(…)` | `/discovery` | One `sync()` and one `close()` for every announcement |

**Install** `@cubicecho/discovery-core` (^1.8) for `/discovery`, `@cubicecho/graphql-mdns-discovery` when the server serves its services document or announces `_graphql._tcp`, `@cubicecho/mcp-discovery` too when the server announces an MCP door, `@cubicecho/provider-discovery` when it announces a `/v1`, and `bonjour-service` when it announces or looks. The advertiser loads each library only when it announces that type: graphql-mdns-discovery unless `graphqlPath` is `null`, mcp-discovery when given an `mcpPath`, provider-discovery when given a `provider`. `bonjour-service` is loaded on the first announcement.

**One copy of discovery-core.** Every discovery library depends on it. Its errors are `instanceof`-checked across them, and its responder is one per copy: two copies are two responders, and stopping one sends a goodbye that takes the other's address records with it. `npm ls @cubicecho/discovery-core` shows one version, deduped.

## discovery/endpoints.ts

```ts
import { discoveryNames, graphqlEndpoint } from '@cubicecho/server-kit/discovery';
import { version } from '../core/config.ts';

/** Every name the server advertises under. Read once: the hostname doesn't change. */
export const names = discoveryNames({ app: 'ai-router', title: 'AI Router' });

/** The GraphQL API, in /.well-known/graphql-services.json. */
export const graphqlApi = graphqlEndpoint(names, {
  version: version(),
  auth: 'Bearer <session token, or a user key>',
});
```

- **`app` is the repository's name** and `title` what people call it. Both go into names other machines keep, so neither changes once a server has shipped.
- **`endpoint` is the API's stable name**, the last part of its service name. Never a path, a port or a version.
- **What's public names no data.** The services document, the TXT records and the `server/discover` answer (its `instructions` too) reach anyone, so they say what kind of thing the server is, never which agents or tables are behind it. `auth` and `mcpRequiredHeaders` say which header; the value is never in any of them. In the `off` auth mode pass `authMode` to `graphqlEndpoint` and the advertiser's options, and the entry says `auth: "none"` ([auth-modes.md](auth-modes.md), "Discovery and health").
- **`pairPath` says where the OIDC pairing page is** (sso.md, "The app's pages"), when the server can be paired: the entry gets `pairing: { url }`, so Heautou can open it. A path only, never a token; left out in `off`.
- `graphqlEndpoint`'s `fields` adds what only this server has, per request: its subscriptions (`{ url: `${origin.replace(/^http/, 'ws')}/graphql`, protocol: 'graphql-ws' }`), or a `schemaUrl`. It wins over the rest.
- A server with several MCP doors or a door per record (mcp-router) announces them itself, with one mcp-discovery `createAdvertiser({ endpoints })` for all of them, each under its own instance name passed through `fitInstanceName`.

## Serving the services document

In `createApp`, at the root and before any auth guard or the static handler:

```ts
import { graphqlDiscoveryMiddleware } from '@cubicecho/graphql-mdns-discovery';

app.use(graphqlDiscoveryMiddleware(() => [graphqlApi]));
```

- **Served whether or not the server announces.** It is public and costs nothing, and a client that was given the address reads it without mDNS.
- It answers only its own path and passes everything else on.
- The URLs in it come from the request's `Host`, so a client on the LAN is told LAN addresses. Behind a proxy that ends TLS, the origin reads as `http`: return paths instead (the library's serving.md).

## server/discover

The MCP door has no document. A client that finds it on the LAN asks the door itself, with `server/discover`, and the door answers on its own (SDK 2, through mcp-host and graphql-mcp): its protocol versions, capabilities, name and `instructions`.

- **It needs no key only in the `trusted` auth mode, and only while the server announces** (its `isWanted` switch is on). In `secure` it stays behind the key like every other request, even while announcing; in `off` everything is open. Every other request needs the key in `secure` and `trusted` alike. The rule, its reasons and the gate are [auth-modes.md](auth-modes.md), "The MCP gate".
- **The SDK answers it before `contextFromRequest` runs**, and graphql-mcp reads the context only for a tool call, so a generated door needs `createMcpGate` from `/mcp` in front to keep it, `initialize` and `tools/list` behind the key. A hand-written key check lets it through only when `authMode === AuthMode.Trusted && announcing() && (await isKeylessDiscover(req))`.
- With `toolsFor` or `serverFor` the context is read first: give a caller without a key an anonymous context there, never an error.
- **How to get a key is keyless too.** The refusal carries `WWW-Authenticate: Bearer resource_metadata="…"`, and `/.well-known/oauth-protected-resource` (and `…/mcp`) names the server's authorization server and scope: mcp.md, "The 401 and protected-resource metadata".

## Announcing

In index.ts, after the app is built:

```ts
import { createLanAdvertiser } from '@cubicecho/server-kit/discovery';
import { log } from './core/log.ts';
import { names } from './discovery/endpoints.ts';

const advertiser = createLanAdvertiser({
  isWanted: mdnsAdvertise,
  options: () => ({ name: names.instance, port: port(), mcpPath: '/mcp', mcpRequiredHeaders: ['Authorization'] }),
  // The server's Logger (boot.md, "Logging"). Left out, the lines go to the console.
  log,
});
const server = app.listen(port(), LISTEN_HOST, () => {
  // After listen, so a watcher that finds the announcement can already reach the server.
  void advertiser.sync();
});
stopOnSignals(server, {
  // First, so the goodbye goes out while the server still answers.
  before: () => advertiser.close(),
  after: closeDatabase,
});
```

- **`_graphql._tcp` unless `graphqlPath` is `null`, `_mcp._tcp` with an `mcpPath`, `_llm._tcp` with a `provider`,** under one instance name and port. `graphqlPath` is `/graphql` unless given.
- **A server announced only as a provider** (agent-router's agents) passes `graphqlPath: null` and a `provider`. It needs no `graphqlEndpoint` and no services document, and doesn't install graphql-mdns-discovery.
- **`mcpRequiredHeaders` names the headers a call needs**, such as `['Authorization']`, in `_mcp._tcp`'s TXT record. Names only, never values. Leave it out for a door anyone may call. An invalid header name makes the MCP announcement fail, and that is only logged: check the log after the first `sync()`.
- **`provider` is an OpenAI-compatible endpoint**, for a server that serves one (llm-router's models, agent-router's agents): `{ path: '/v1', kind: 'models' }` or `kind: 'agents'`, with `requiredHeaders` as for MCP and `apis` left out for `openai-chat`. mDNS says only where it is and what kind; a client asks `GET /v1/models` for the list, so the list never goes in the record.
- **One that fails is logged and the server carries on.** The name taken, multicast blocked: discovery is never a reason not to serve. The next `sync()` tries again.
- **`options` is read when an announcement starts**, so a changed port takes effect on the next one.
- **`close()` is for good.** A `sync()` after it (a settings save racing the shutdown) announces nothing, so the process never exits leaving a record other servers would still list.
- Listen on the LAN (`0.0.0.0`), not only localhost, or what is announced can't be reached.

## The switches

The kit reads no environment. Whether the server announces is the server's own switch, passed as `isWanted`, wherever it keeps it: an env flag read in core/config.ts, a row in its settings table, a constant.

- **Off unless the server turns it on.** mDNS needs the host's network (Docker below), and a server that is never looked for has no reason to multicast.
- **It is read on every `sync()`.** A switch the server keeps in its database calls `advertiser.sync()` after saving it, and the announcement starts or stops without a restart.
- **Announcing and looking are two switches.** One says the server may be found, the other that it trusts the network enough to suggest what it finds.

## Looking for others

What a server does with what it finds is its own: the kit has no part in it. Use the libraries' watchers, `watchGraphqlServices` from `@cubicecho/graphql-mdns-discovery/mdns` and `watchServers` from `@cubicecho/mcp-discovery/mdns`, which reports one server per announced instance with its `server/discover` answer, or null when it wants credentials first. `discoverServer(url)` asks one endpoint directly:

- Import them with `await import(…)` behind the server's own switch, so a server that doesn't look never loads them.
- Skip `names.instance`: a server that announces sees itself.
- **A found server is a suggestion.** Anything on the network can announce. A person adds it, or the server's own rule allows it, never the name alone.
- Stop the watch in `stopOnSignals`'s `before`, beside `advertiser.close()`.

## Docker

Docker's default bridge network drops multicast. A container that announces or looks runs with `network_mode: host`, and the switch stays off in any compose file that doesn't.

## Testing it

- **The services document**, in `http/app.test.ts` (testing.md): it lists `names.serviceName('graphql')` with the request's origin, and holds no secret.
- **`server/discover`**: `discoverServer(url)` from `@cubicecho/mcp-discovery` answers without a key, and through the door's key check; the answer names no data.
- **The announcement**, without multicast: `createLanAdvertiser`'s `announce` takes a function per type, which a test records, `requiredHeaders` included. Real multicast is the libraries' to test, and is skipped when `CI=true`.
