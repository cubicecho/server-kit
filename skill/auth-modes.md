# Auth modes

How a server offers `secure`, `trusted` and `off` with `/auth-mode`, read from its own prefixed variable, and what each mode changes in boot, the context, the doors and discovery.

**Contents:** [The modes](#the-modes) · [Reading the mode](#reading-the-mode) · [Guards](#guards) · [The off mode](#the-off-mode) · [The MCP gate](#the-mcp-gate) · [The pairing window](#the-pairing-window) · [Discovery and health](#discovery-and-health) · [Moving off SECURE_LOCAL_NET](#moving-off-secure_local_net)

## The modes

| | `secure` (default) | `trusted` | `off` |
|---|---|---|---|
| Credential | Required | Required | None: a call without one acts as the owner |
| Plain http | Warned about at boot on a public URL | Fine | Fine |
| A keyless MCP request | 401 | 401, but `server/discover` is answered while announcing | Answered |
| 401 and protected-resource metadata | Served | Served | Left out |
| Public client address | Served | 403 | 403 |
| Public bind | Fine | Fine | Refuses to boot |

- **`secure` is today's behaviour.** Nothing changes for a server that sets nothing.
- **A multi-user server offers only `secure`** (ravocal): `offered: [AuthMode.Secure]`, and any other value refuses to boot.
- **`trusted` opens a pairing window**: for 10 minutes after boot, while no provider is paired and there is no account, anyone on a private address may pair one (see [The pairing window](#the-pairing-window)).

**What `trusted` trusts.** For 10 minutes after boot, anyone on the LAN can pair a provider and, by signing in through it, become the owner. A provider paired in that window stays paired, and since accounts are linked by email, it can sign in as any account whose email it vouches for. That is the trust `trusted` places in the LAN, by design. If the network isn't trusted, run `secure`.

## Reading the mode

In `config.ts` or `index.ts`, never in the kit:

```ts
import { AuthMode, checkAuthMode, parseAuthMode, warnStrayAuthVariables } from '@cubicecho/server-kit/auth-mode';
import { log } from './log.ts'; // the server's Logger (boot.md, "Logging")

/** The one variable this server reads its mode from. */
export const AUTH_MODE_VARIABLE = 'NOTES_AUTH_MODE';

warnStrayAuthVariables(process.env, AUTH_MODE_VARIABLE, log);
export const authMode = parseAuthMode(process.env[AUTH_MODE_VARIABLE], {
  variable: AUTH_MODE_VARIABLE,
  offered: [AuthMode.Secure, AuthMode.Trusted, AuthMode.Off],
});

// index.ts, before listen:
checkAuthMode({ mode: authMode, variable: AUTH_MODE_VARIABLE, listenHost: HOST, serverUrl: SERVER_URL, log });
```

- **The variable is `<APP>_AUTH_MODE`**, the app's name upper-cased (`ENGRAFO_AUTH_MODE`). One compose file or shared `.env` can then set each app apart, and a bare `AUTH_MODE` opens nothing: `warnStrayAuthVariables` says so at boot.
- **Unset or empty is `secure`. A typo is a boot error** (`AuthModeError`, a `DatabaseBootError`) that names the allowed values. Never fall back.
- **`checkAuthMode` logs the mode on every boot** through the server's `Logger`, as a `warn` in `trusted` and `off`, and refuses `off` unless the listen address is loopback or private. A wildcard bind passes only when every interface is private, as in a container on a bridge network; on a host with a public address, pass `HOST=192.168.1.10` or `127.0.0.1`. It also refuses `off` when `SERVER_URL` is a public name (`https://notes.example.com`): behind Traefik or any reverse proxy every caller arrives from the proxy's private address, so the bind check passes and the internet would be the owner. A server the internet reaches runs `secure`.
- With zod parsing the whole environment, use `authModeSchema` in it, then check `offered` yourself, or call `parseAuthMode` on the raw value.
- **Name the modes from `/auth-mode`, never as strings**: `AuthMode.Off`, `AUTH_MODES` for every mode (what `offered` is when left out) and `DEFAULT_AUTH_MODE` for what an unset variable means. `isPrivateListen(host)` is the bind check `checkAuthMode` already runs, so a server doesn't call it.

## Guards

First in `createApp`, ahead of every route:

```ts
app.use(authModeGuards({ mode: authMode, allowedHosts: () => [serverUrl(), ...allowedOrigins()], allowedOrigins }));
```

- **One middleware, which only calls `next` in `secure`.** In `trusted` and `off`: a public `req.ip` is refused, then a foreign `Host` (DNS rebinding), then a foreign `Origin`, each with 403. These are `/http`'s `createHostMiddleware` and `createOriginMiddleware` (boot.md); don't mount them twice.
- **The public-address refusal is `createClientAddressMiddleware`**, which `authModeGuards` mounts first: don't mount it yourself. Code that differs only between `secure` and the other two asks `isNetworkTrusted(authMode)`, true in `trusted` and `off`.
- **`req.ip` is only right when `trust proxy` is** (auth.md, the throttle). Behind a proxy on the LAN, trust that proxy; never `true` on a port the internet reaches.
- **Keep Yoga's CSRF protection on** in every mode. `off` drops credentials, not the browser's protections.

## The off mode

A call with no credential acts as the instance's owner, on `/graphql` and `/mcp` alike. graphql-casl refuses anonymous callers, so skipping the key check alone isn't enough: the context has to name the owner.

```ts
import { ownerWhenKeyless } from '@cubicecho/server-kit/auth-mode';

export const contextFor = ownerWhenKeyless(buildContext, { authMode, owner: (ip) => ownerContext(db, ip) });
// /graphql: context: ({ request, req }) => contextFor(request.headers, req.ip)
// /mcp:     contextFromRequest: contextFromRequest(contextFor)
```

- **`owner` builds the context a signed-in owner would get**: the first admin (`claimFirstAdmin`, auth.md), with the same abilities. A server with no owner yet (before setup) throws there, which reaches the client as an error.
- **A credential that is sent is still checked.** `ownerWhenKeyless` hands it to the app's factory, so a bad key is refused, never upgraded to owner. A credential is an `Authorization` header or the app's own better-auth session cookie (`hasCredential`).
- **A server that uses session cookies passes its `cookiePrefix`** (better-auth's `advanced.cookiePrefix`) to `ownerWhenKeyless` and `createMcpGate`, and gives each app its own. A browser sends every app on one host the same cookies whatever the port, so with the default `better-auth` prefix on two apps, signing in to one sends that session to the other, and in `off` it takes the owner context away. Only `<prefix>.session_token` and `<prefix>-session_token`, with or without `__Secure-`, count.
- **No 401 and no metadata**: keep `mountProtectedResourceMetadata` and every challenge in one place in `createApp` (mcp.md) and leave them out when `authMode === AuthMode.Off`, so an MCP client connects with the bare URL: `claude mcp add --transport http notes http://nas.lan:4000/mcp`.
- **Wrap once.** A door handed an already-wrapped factory takes `contextFromRequest(contextFor)`; `contextFromRequest(buildContext, { authMode, owner })` is the same for a door whose factory isn't.

## The MCP gate

A generated door needs a key for **every request** in `secure` and `trusted`: `initialize`, `tools/list`, `server/discover`, notifications, batches, GET and DELETE. graphql-mcp reads `contextFromRequest` only when a tool is called, so a door is open to everything else whatever its context does, and its tool list, generated from the schema, names every table and field. The 2026-07-28 spec also expects a protected server to answer any request without a token with a 401. Put the gate in front:

```ts
const gate = createMcpGate({
  authMode,
  isAnnouncing: () => announcing(),
  isCaller: async (headers, ip) => (await contextFor(headers, ip)).userId !== null,
  message: `Send Authorization: Bearer ${API_KEY_PREFIX}….`,
  challenge: MCP_CHALLENGE,
});
app.all('/mcp', express.json({ limit: HTTP_DEFAULTS.bodyLimit }), gate, mcpHandler);
```

- **`secure`:** a request without a valid credential (as `isCaller` judges it) gets a 401 with the challenge, in JSON-RPC's envelope with the request's id. So does one with a bad credential. A keyless client can't even connect.
- **`trusted`:** the same, but a keyless `server/discover` is answered **while the server announces itself on the LAN** (its `isWanted` switch to `createLanAdvertiser`), so a client that found the door there can ask what it is. Its first real request still needs the key.
- **`off`:** everything passes, with no challenge. A `server/discover` with a bad credential is refused, and the context refuses one sent with anything else.
- **The check is `isCaller` or `resolveCaller`, exactly one** — carrying both or neither throws. `resolveCaller` resolves the credential to the caller itself, the API key's record say, and the gate attaches it to the request: downstream reads it with `mcpCaller<T>(request)` and never verifies the key twice. The check runs on every credentialed request that is not already open, so keep it a key lookup.
- **`isAnnouncing` reads the same switch** as `createLanAdvertiser`'s `isWanted`, per request, so turning announcing off closes the keyless answer at once.
- **The bypass is `isKeylessDiscover(req)`**, mcp-host's, re-exported from `/mcp`: a single POSTed `server/discover` on the 2026-07-28 path (`isLegacyRequest` says not legacy). It ignores credentials, since the answer is the same with or without one. A hand-written door uses it in its own key check: `authMode === AuthMode.Trusted && announcing() && (await isKeylessDiscover(req))`.
- **Why `server/discover` is not always open:** its answer carries `instructions`, which can name tenant data, and a server nobody found on the LAN gains nothing from answering it keylessly. In `secure` the keyless way to learn what a door is, is its protected-resource metadata (mcp.md).
- **`createDiscoverGate` is the old, deprecated name** of `createMcpGate`, from when it guarded only `server/discover`. It now guards everything too.
- **Test a refusal by calling**: in `trusted` while announcing, a modern client connects keylessly and fails its first real call.

## The pairing window

```ts
// auth/pairing.ts, made once at boot
import { createPairingWindow } from '@cubicecho/server-kit/auth-mode';

export const pairing = createPairingWindow({
  authMode,
  startedAt: new Date(),
  isPaired: () => hasOidcProvider(db), // the app's own: any provider, paired or from the environment
  hasAccounts: () => hasUsers(db), // auth/admin.ts
});
```

- **It is how Heautou connects an app found on the LAN** (cubicecho/heautou#47): Heautou opens the app's pairing page (sso.md, "The app's pages"), and in `trusted` a person on the LAN confirms there without the app's admin, like Heautou's own first-admin setup.
- **Only in `trusted`, only from a private address, only before the first pairing and the first account.** The window shuts at `PAIRING_DEFAULTS.openMinutes` (10) after boot, and at the first pairing or the first account for good: unpairing doesn't open it again, so changing a paired provider always needs the admin. In `secure` it admits nobody; in `off` there is nothing to pair.
- **`hasAccounts` is required**, because accounts are linked to a provider by email address: a stranger who paired their own provider on an instance with accounts would sign in as the admin. The window asks it, so `canPair` can't let that through whatever order it asks in.
- **One caller at a time.** A caller it admits holds the window until their `as` settles, and anyone else is refused meanwhile, so two people on the LAN can't pair two providers at once. A second caller who sees `canPair` false while someone else pairs can ask again once that call is done.
- **`run` returns the whole of the work.** The window is given back when `run`'s promise settles, and the caller is refused from then on. So `as` wraps the pairing call itself and returns its promise: as middleware (`app.use((req, res, next) => pairing.as(req.ip, next))`), `run` returns before the request is handled and nothing in it is ever admitted.
- **`isPaired` counts every provider**, from the environment too: a server with `OIDC_ISSUER` set has its provider already.
- **The caller's address rides with `as`**, because better-auth asks `canPair` with a user and nothing else: `pairing.as(ctx.ip, () => gate.as(code, () => ctx.auth.api.pairOidcProvider(…)))`, and `canPair` asks `pairing.isAdmitted()` (sso.md, "Who may pair"). `ctx.ip` is `req.ip`, so set `trust proxy` behind a proxy (Guards).

## Discovery and health

- **`graphqlEndpoint(names, { auth, authMode })`**: in `off` the services entry lists no headers and says `auth: "none"`.
- **`createLanAdvertiser`'s `options()` takes `authMode`**: in `off` the `_mcp._tcp` and `_llm._tcp` records name no required headers. No TXT layout (mcp-discovery's v2, graphql-mdns-discovery's v1, provider-discovery's) has a key for the mode itself, so a LAN client learns `auth: none` from the services document, or by connecting. Adding a TXT key is a change to those libraries.
- **`graphqlEndpoint(names, { pairPath })`** says where the pairing page is, so Heautou can find it; not in `off`. The LAN announcement carries it once graphql-mdns-discovery has a TXT key for it (cubicecho/graphql-mdns-discovery#9).
- **`/healthz` reports the mode**: `checkHealth(db, version, log, authMode)` adds `authMode` (boot.md).

## Moving off SECURE_LOCAL_NET

`SECURE_LOCAL_NET` made an address the whole credential, and apps read it three different ways. One release per app, `feat!:` when a deployment relied on it:

1. `SECURE_LOCAL_NET=true` becomes `<APP>_AUTH_MODE=off`, with the server listening on loopback or a private address (`checkAuthMode` refuses otherwise). Unset or `false` becomes nothing: `secure` is the default.
2. Delete every read of `SECURE_LOCAL_NET` and every address check it drove; `authModeGuards` and `ownerWhenKeyless` replace them.
3. Call `warnStrayAuthVariables` at boot, so a leftover `SECURE_LOCAL_NET` or bare `AUTH_MODE` is reported.
4. The release notes name the new variable and the mapping above.
