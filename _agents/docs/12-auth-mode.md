# Auth modes

`@cubicecho/server-kit/auth-mode` is how much a server asks of a caller: `secure` (the default), `trusted` or `off`. It needs `zod`, an optional peer. The kit reads no environment: each app reads its own prefixed variable (`NOTES_AUTH_MODE`) and passes the value, so one shared `.env` can set each app apart, and a stray `AUTH_MODE=off` opens nothing.

- [Boot](#boot)
- [The off mode](#the-off-mode)
- [Guards](#guards)
- [The pairing window](#the-pairing-window)
- [Elsewhere in the kit](#elsewhere-in-the-kit)
- [Moving off SECURE_LOCAL_NET](#moving-off-secure_local_net)

| Mode | Credentials | Plain http | A keyless MCP request | Client addresses |
|---|---|---|---|---|
| `secure` | Required | Warned about at boot for a public URL | Refused (401), whatever its method | Any |
| `trusted` | Required | Fine | Refused (401), but `server/discover` is answered while the server announces on the LAN | Loopback and private only |
| `off` | None: a call without one acts as the owner | Fine | Answered | Loopback and private only; refuses to boot on a public bind or a public `serverUrl` |

**What `trusted` trusts.** For 10 minutes after boot, anyone on the LAN can pair a provider and, by signing in through it, become the owner. A provider paired in that window stays paired, and since accounts are linked by email, it can sign in as any account whose email it vouches for. That is the trust `trusted` places in the LAN, by design. If the network isn't trusted, run `secure`.

## Boot

```ts
import { checkAuthMode, parseAuthMode, warnStrayAuthVariables } from '@cubicecho/server-kit/auth-mode';

const VARIABLE = 'NOTES_AUTH_MODE';
warnStrayAuthVariables(process.env, VARIABLE, log);
const authMode = parseAuthMode(process.env[VARIABLE], { variable: VARIABLE });
checkAuthMode({ mode: authMode, variable: VARIABLE, listenHost: HOST, serverUrl: SERVER_URL, log });
```

- `parseAuthMode(value, { variable, offered? })` reads unset and empty as `secure`. Anything that is not a mode, or a mode not in `offered`, throws `AuthModeError`, naming the variable and the allowed values; it never falls back. A multi-user server passes `offered: [AuthMode.Secure]`.
- `AuthModeError` is a `DatabaseBootError`, so boot prints it as a sentence.
- `authModeSchema` is the zod schema behind it (default `secure`), for an app that parses its whole environment with zod. `AuthMode` (`Secure`, `Trusted`, `Off`), `AUTH_MODES` and `DEFAULT_AUTH_MODE` name the values.
- `warnStrayAuthVariables(env, variable, log?)` warns once each when an unprefixed `AUTH_MODE` or the retired `SECURE_LOCAL_NET` is set, since neither does anything. The app passes its env object; the kit never reads `process.env`.
- `checkAuthMode({ mode, variable, listenHost?, serverUrl, log? })` logs the mode through `log`, a `Logger` (11-log.md), `consoleLogger` unless given: an `info` in `secure`, a `warn` in `trusted` and `off`, each with `authMode` in its fields. It warns about a plain-http `serverUrl` that is not loopback in `secure`, and in `off` throws `AuthModeError` unless the server listens on loopback or a private address (the ranges `isPrivateAddress` takes, below). A wildcard bind (no host, `0.0.0.0`, `::`) passes only when every interface's address is private, as in a container on a bridge network. `off` also throws when `serverUrl`'s host is not private by `isPrivateHost` (`db`: localhost, a dotless name, a private-use suffix such as `.lan`, or a private address): a public URL means a reverse proxy brings the internet in, and behind it every caller's `req.ip` is the proxy's private address, so the bind check alone would let anyone act as the owner.
- `isPrivateAddress(ip)` is true for 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16, ::1, fc00::/7 and fe80::/10, IPv4-mapped forms included, and false for any name. `isPrivateListen(host)` is the bind check above.

## The off mode

```ts
import { ownerWhenKeyless } from '@cubicecho/server-kit/auth-mode';

const contextFor = ownerWhenKeyless(appContextFor, { authMode, owner: () => ownerContext(db) });
// Yoga: context: ({ request }) => contextFor(request.headers, ip)
// /mcp: contextFromRequest(contextFor)
```

- `ownerWhenKeyless(contextFor, { authMode, owner, cookiePrefix?, isCredentialed? })` returns the app's factory as it is outside `off`. In `off`, a call with no credential gets `owner(ip)`: the owner's principal as the app builds it for a signed-in owner, so graphql-casl lets it through. A credential that is sent still goes to the app's factory, so a bad one is refused as in every mode.
- `hasCredential(headers, cookiePrefix?)` is the default `isCredentialed`, with the `cookiePrefix` given: a non-empty `Authorization`, or the app's own better-auth session cookie, `<prefix>.session_token` or `<prefix>-session_token`, with or without `__Secure-`, with a value (an empty cookie is none). `cookiePrefix` is the app's better-auth `advanced.cookiePrefix`, `better-auth` unless given or given empty, as better-auth reads it. Another prefix's cookie is not a credential: apps on one host receive each other's cookies, whatever the port, so each app sets its own prefix and passes it here.
- `/mcp`'s `contextFromRequest(contextFor, { authMode, owner })` wraps the factory the same way, for a door whose factory isn't already wrapped.
- **No 401 and no metadata in `off`**: leave `mountProtectedResourceMetadata` and every `WWW-Authenticate` out (06-http.md), so an MCP client connects with the bare URL.

## Guards

```ts
import { authModeGuards } from '@cubicecho/server-kit/auth-mode';

app.use(authModeGuards({ mode: authMode, allowedHosts: () => [serverUrl(), ...names], allowedOrigins: () => origins }));
```

- `authModeGuards({ mode, allowedHosts, allowedOrigins, reject? })` is one middleware, which only calls `next` in `secure`. In `trusted` and `off` it runs `createClientAddressMiddleware`, then `/http`'s `createHostMiddleware` and `createOriginMiddleware`, each refusing with 403 (`sendForbidden`, or `reject`).
- `createClientAddressMiddleware(reject?)` refuses a `req.ip` that is not loopback or private. `req.ip` honors `trust proxy`: set it to the proxy, never `true` on a port the internet reaches.
- Keep Yoga's CSRF protection on in every mode.
- `isNetworkTrusted(mode)` is true for `trusted` and `off`.

## The pairing window

```ts
import { createPairingWindow } from '@cubicecho/server-kit/auth-mode';

export const pairing = createPairingWindow({
  authMode,
  startedAt: new Date(),
  isPaired: () => hasOidcProvider(db),
  hasAccounts: () => hasUsers(db),
});
// canPair: the admin; or, while there are no accounts, the setup gate or the pairing window
// pairSso: pairing.as(ctx.ip, () => gate.as(code, () => ctx.auth.api.pairOidcProvider(…)))
```

- `createPairingWindow({ authMode, startedAt, isPaired, hasAccounts }, overrides?, now?)` lets someone on the LAN pair an OIDC provider without the admin, in `trusted` only, for `PAIRING_DEFAULTS.openMinutes` (10) after `startedAt`, while `isPaired()` and `hasAccounts()` both say false. In `secure` and `off`, `endsAt` is null and it admits nobody.
- `as(ip, run)` runs `run` as a caller from `ip` (`req.ip`, which honors `trust proxy`); `isAdmitted()` answers for that caller inside it, however deep, as `SetupGate.isAdmitted()` does. better-auth asks `canPair` with a user and nothing else, which is why the address travels this way.
- `isAdmitted()` is false for a public address or none, outside `as`, after `endsAt`, and once `isPaired()` or `hasAccounts()` has said true: the window shuts at the first pairing or the first account and stays shut when the provider is unpaired, so changing a paired provider, or pairing one where accounts exist, always needs the admin. Accounts are linked to a provider by email address, so a stranger's provider paired over an account would sign in as it. It asks `isPaired`, then `hasAccounts`, only for a caller it would otherwise admit.
- It admits one caller at a time: a caller it admits holds the window until their `as` settles, and anyone else asking meanwhile is refused, so two callers at once can't pair two providers. Wrap only the call that pairs (and the one that lists, for `canPair`) in `as`, so the window is held no longer than that call. `run` returns that call's promise, the whole of the work: once it has settled the caller is refused, so a callback it handed on (Express's `next`) or a promise nobody awaits is never admitted, and can't take the window after it was given back. A `run` that never settles holds the window until it shuts.

## Elsewhere in the kit

- `/mcp`'s `createMcpGate({ authMode, isAnnouncing, isCaller, message, challenge? })` goes in front of a generated door (07-mcp.md) and guards every request: in `secure` and `trusted` one without a valid credential gets a 401 with the challenge, except, in `trusted`, a keyless `server/discover` while `isAnnouncing()`; in `off` everything passes and no challenge is sent. `createDiscoverGate` is its deprecated old name.
- `/http`'s `checkHealth(db, version, log, authMode)` adds `authMode` to `/healthz`.
- `/discovery`'s `graphqlEndpoint(names, { authMode })` lists no headers and says `auth: "none"` in `off`; `createLanAdvertiser`'s `options().authMode` drops the `_mcp._tcp` record's required headers in `off`. Neither TXT layout has a key for the mode.
- `/discovery`'s `graphqlEndpoint(names, { pairPath })` adds `pairing: { url }` to the services entry, except in `off` (09-discovery.md).

## Moving off SECURE_LOCAL_NET

`SECURE_LOCAL_NET=true` (open to the local network) becomes `<APP>_AUTH_MODE=off`, with the server listening on loopback or a private address. `SECURE_LOCAL_NET=false` or unset becomes nothing: `secure` is the default. Delete every read of `SECURE_LOCAL_NET`, add `warnStrayAuthVariables` so a leftover one is reported, and say in the release notes which variable the server now reads.
