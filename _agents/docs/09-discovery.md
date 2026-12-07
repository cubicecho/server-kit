# Discovery

`@cubicecho/server-kit/discovery` names a server the way every cubicecho server is named, lists its GraphQL API in its services document, and keeps its `_graphql._tcp`, `_mcp._tcp` and `_llm._tcp` announcements in step with a switch the app owns. It needs `@cubicecho/discovery-core` (^1.8), an optional peer, `@cubicecho/graphql-mdns-discovery` to serve the services document or announce `_graphql._tcp`, `@cubicecho/mcp-discovery` (^0.10) only to announce an MCP door, `@cubicecho/provider-discovery` (^0.1) only to announce an OpenAI-compatible endpoint, and `bonjour-service` to announce.

An MCP door has no document of its own: mDNS says where it is, and a client asks the door itself with `server/discover` (MCP 2026-07-28), which the door answers without a key (07-mcp.md). How to get a key is keyless too: the server's OAuth protected-resource metadata, at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`, names its authorization server and scope (06-http.md).

```ts
import { graphqlDiscoveryMiddleware } from '@cubicecho/graphql-mdns-discovery';
import { createLanAdvertiser, discoveryNames, graphqlEndpoint } from '@cubicecho/server-kit/discovery';

const names = discoveryNames({ app: 'shop', title: 'Shop' });
app.use(graphqlDiscoveryMiddleware(() => [graphqlEndpoint(names, { version, auth: 'Bearer <API key>' })]));

const advertiser = createLanAdvertiser({
  isWanted: () => settings.mdnsAdvertise,
  options: () => ({
    name: names.instance,
    port,
    mcpPath: '/mcp',
    mcpRequiredHeaders: ['Authorization'],
    provider: { path: '/v1', kind: 'models', requiredHeaders: ['Authorization'] }, // only a server with a /v1
  }),
  log, // the server's Logger (11-log.md); left out, consoleLogger
});
server.listen(port, '0.0.0.0', () => void advertiser.sync());
```

- `discoveryNames({ app, title, host?, repository? })` gives `instance` (`Shop on nas`), `slug`, `repository` (`https://github.com/cubicecho/<app>`) and `serviceName(endpoint)` (`io.github.cubicecho.shop.nas/<endpoint>`). `host` is `os.hostname()` unless given. `instance` goes through discovery-core's `fitInstanceName`, so it is one DNS label, as mDNS needs: a dot becomes `-` (`Shop on nas.lan` is `Shop on nas-lan`), and a name over 63 bytes is cut and ends in `~` and 6 hex characters of its hash. Both announcements go out under it, and a server that watches the network skips its own by it.
- `graphqlEndpoint(names, { path?, endpoint?, version?, description?, auth?, authMode?, pairPath?, fields? })` is one entry for `graphqlDiscoveryMiddleware`. `path` is `/graphql` and `endpoint` `graphql` unless given. `auth` describes the `Authorization` header; the value is never in the document. `fields(context)` adds per-request fields, such as subscriptions, and wins over the rest. `authMode: 'off'` (12-auth-mode.md) drops the headers and adds `auth: "none"`; the document's entries are open objects, so clients that don't know the field ignore it. `pairPath`, such as `/pair`, is where the app's OIDC pairing page is: the entry carries `pairing: { url }` on the origin the client reached, so a provider such as Heautou can open it, and leaves it out in `off`. A `pairPath` that isn't a path on the server, or doesn't read back as written once resolved (`pair`, `//host`, a URL, a backslash, a tab, CR or LF, which a URL parser drops), throws a `TypeError`.
- `createLanAdvertiser({ isWanted, options, log?, announce? })` announces `_graphql._tcp` unless `options()` has `graphqlPath: null`, `_mcp._tcp` when it has an `mcpPath`, and `_llm._tcp` when it has a `provider`, under one name and port. `isWanted` is read on every `sync()`, `options` when an announcement starts. `log` is a `Logger` (11-log.md), `consoleLogger` unless given: an announcement that starts or stops is an `info`, one that fails a `warn` (`LAN discovery: could not advertise`, or `LAN discovery: the responder failed` once it was up) with the error, through `serializeError`, in `error` and never in the message, each with `service` (`GraphQL`, `MCP` or `Provider`). A failed announcement is retried on the next `sync()`. It loads each type's library only to announce that type (graphql-mdns-discovery, mcp-discovery, provider-discovery), and the error says how to install one that is missing. A server that announces only a provider, with `graphqlPath: null`, needs neither `graphqlEndpoint` nor the services document, and never loads graphql-mdns-discovery: `discoveryNames` takes what it needs from discovery-core. `announce` replaces each type's announcer, for tests.
- `mcpRequiredHeaders` names the headers the MCP door needs for a call, such as `['Authorization']`, and goes into `_mcp._tcp`'s TXT record. Names only: the announcement is public, and never carries a value. Leave it out for a door anyone may call. `authMode: 'off'` in the options drops it, whatever it says. Neither TXT layout has a key for the auth mode, so `auth: none` is said only in the services document. A name that isn't a valid header name makes the `_mcp._tcp` announcement fail; that is only logged, and `_graphql._tcp` goes out as usual.
- `provider: { path?, kind, requiredHeaders?, apis? }` is an OpenAI-compatible endpoint, announced through provider-discovery's `advertise`. `path` is its base, `/v1` unless given, under which a client reads `GET <path>/models`; `kind` says whether those ids are `models` or `agents`; `apis` is `['openai-chat']` unless given. `requiredHeaders` are names only, as for MCP, and `authMode: 'off'` drops them too. A server that watches for providers calls provider-discovery's `watchProviders` itself.
- `close()` stops every announcement, for good: a `sync()` after it announces nothing, so a switch that changes while the server stops can't leave a record behind. Call it first in `stopOnSignals`'s `before`.
- The kit reads no environment: where the switch lives is the app's choice.
- Keep one copy of `@cubicecho/discovery-core` (`npm ls @cubicecho/discovery-core`). Two copies are two mDNS responders, and stopping one withdraws the other's address records.
