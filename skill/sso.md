# SSO: OIDC sign-in, and pairing a provider from the app

How a server signs people in through OIDC and pairs its provider from a setup URL, with `signInPlugins({ oidc })` and `mountAuthRedirects`.

**Contents:** [Decisions](#decisions-dont-re-litigate) · [Files](#files) · [Environment and config](#environment-and-config) ·
[Tables](#tables) · [createAuth](#createauth) · [The two browser legs](#the-two-browser-legs) ·
[Who may pair](#who-may-pair-authadmints) · [sso/resolvers.ts](#ssoresolversts-the-apps-graphql) ·
[The app's pages](#the-apps-pages) · [Testing](#testing) · [Moving an app off hand-written pairing](#moving-an-app-off-hand-written-pairing)

**Every app and service ships OIDC sign-in, and its provider can be paired from the app.** An operator either sets `OIDC_ISSUER` and friends, or pastes a setup URL from their provider (heautou, or any provider with OAuth 2.0 Dynamic Client Registration) into the login page or Settings. The server registers itself (RFC 7591), and the button appears without a restart. Unpairing deletes the client at the provider (RFC 7592).

Why it is the default: self-hosters run several cubicecho apps against one provider, and copying a client id, secret and redirect URI into each `.env` is the step that goes wrong. A setup URL is one paste, and the server registers exactly the redirect URI it serves.

**The protocol is `@cubicecho/better-auth-oidc-pairing`**, which `signInPlugins` includes. Never write discovery, registration, the flow or the hand-off by hand; its README is the reference for options, endpoints and refusals. This file is what a server adds around it.

- **Leaving it out** is `oidc: false`, with the reason in a comment beside it, and then none of this file applies. The exceptions are in the `cubicecho-backend` skill's service.md.
- **In a service, enforced roles come first, or in the same release**: without them every account is a full operator. Its admin flag is `users.role` instead of `isAdmin`; everything else is the same.
- **Anyone the provider lets in may sign in.** Who that is gets decided at the provider (heautou groups).

Reference: `cubicecho/ethos` (`server/src/sso/`, `server/src/auth/admin.ts` and their tests).

## Decisions (don't re-litigate)

| Concern | Choice |
|---|---|
| Protocol | OIDC authorization code flow, through `@better-auth/sso` and the pairing plugin |
| Providers | Several. The environment's (`OIDC_ISSUER`) is fixed and shown as such; up to `maxPairedProviders` more are paired in the app |
| Where they are kept | Rows of `sso_providers`, read at each sign-in, so **the auth instance is built once, at boot, and never rebuilt** |
| Session hand-off | The callback ends on the app's `/auth/sso?token=…` with a one-time token, swapped for a bearer session over GraphQL. The session never rides in a URL or becomes a cookie |
| REST routes | Not mounted, but for the two a browser must be redirected through |
| Who may pair | The admin at any time. While there are no accounts, **whoever may set the instance up** (auth.md). The first account becomes the admin |
| Account linking | An address the provider vouches for signs in to the account that has it. The providers are the operator's own |
| Secrets | The setup token is sent once, to the issuer's registration endpoint, and never stored or logged. `sso_providers` holds client secrets and registration tokens and is not in the GraphQL schema |

## Files

```
db/src/models/sso-providers.ts   # @better-auth/sso's table, with the pairing plugin's columns
db/src/models/users.ts           # + isAdmin
server/src/
  core/config.ts                 # serverUrl, oidcConfig, OIDC_PROVIDER_ID
  core/preflight.ts              # the OIDC_* checks
  auth/better-auth.ts            # signInPlugins({ oidc })
  auth/admin.ts                  # isAdmin, claimFirstAdmin, hasUsers, mayChangeSignIn
  auth/endpoints.ts              # serves verifyOidcSignIn, throttled
  http/app.ts                    # mountAuthRedirects
  sso/resolvers.ts               # applySsoExtension: ssoSetup, pairSso, unpairSso
app/app/auth/sso.tsx             # spends the one-time token
```

An app with `auth-host.ts`, `sso/pairing.ts` or `sso/settings.ts` is on the old design (the last section).

## Environment and config

| Variable | Meaning |
|---|---|
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The environment's provider. All three or none: `@better-auth/sso` has no public clients |
| `OIDC_CLIENT_AUTH` | `client_secret_basic` or `client_secret_post`. Falls back to `OIDC_DEFAULTS.clientAuth` |
| `OIDC_NAME` | What its button says. Falls back to `OIDC_DEFAULTS.providerName` |
| `SERVER_URL` | Where a browser reaches this server. `APP_URL` in production (one origin), `http://localhost:PORT` in development |

- The redirect URI is the kit's `oidcRedirectUri(serverUrl(), providerId)`: `${serverUrl()}/api/auth/sso/callback/${providerId}`. Log the environment provider's at boot: it is what the operator copies into the provider, exactly.
- `OIDC_PROVIDER_ID` (`oidc`) is the id the environment's provider is kept under.
- **Preflight refuses half a setup**: one of the three variables without the others, an issuer that isn't a URL, an `OIDC_CLIENT_AUTH` it doesn't know.

## Tables

```ts
/**
 * The OIDC providers people sign in with: `@better-auth/sso`'s model with the pairing plugin's columns. Written only
 * by the plugin. It holds client secrets and registration tokens, so it is not in the GraphQL schema.
 */
export const ssoProviders = pgTable(
  'sso_providers',
  {
    id: id(),
    issuer: text('issuer').notNull(),
    // JSON in the shape @better-auth/sso reads, client secret included.
    oidcConfig: text('oidc_config'),
    samlConfig: text('saml_config'),
    // Always null: pairing is the instance's, not a user's.
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    providerId: text('provider_id').notNull(),
    organizationId: text('organization_id'),
    domain: text('domain').notNull(),
    domainVerified: boolean('domain_verified'),
    name: text('name'),
    // `env` or `paired`. A row without one is not the plugin's.
    source: text('source'),
    registrationAccessToken: text('registration_access_token'),
    registrationClientUri: text('registration_client_uri'),
  },
  (table) => [uniqueIndex('uq_sso_providers_provider_id').on(table.providerId), index('idx_sso_providers_user_id').on(table.userId)],
);
```

- The property names are the ones better-auth reads, so keep them.
- **It is in `SERVER_TABLES`**, which buildSchema excludes beside `AUTH_TABLES`.
- **`users.isAdmin`**: `boolean('is_admin').notNull().default(false)`. One flag, because the only thing it gates in an app is how people sign in. A service has `users.role`.

## createAuth

`signInPlugins({ …, oidc: { clientName, canPair, pinned } })`, as in auth.md:

- `ssoProvider: ssoProviders` is one of the preset's `tables`.
- **`pinned` is `oidcConfig()`, passed by index.ts and nowhere else.** The plugin keeps the `oidc` row in step with it, and `null` deletes that row. An instance built only to describe the GraphQL fields leaves it out, or it would delete the real one's row.
- `databaseHooks.user.create.after` calls `claimFirstAdmin`. Every way an account is made goes through better-auth's adapter, so this is the one place the first account becomes the admin.
- Building the instance reads nothing from the database, so index.ts calls `await auth.api.listOidcProviders({ headers: new Headers() })` once after migrating: a bad table or a clashing `oidc` row stops the boot instead of the first sign-in.

## The two browser legs

`mountAuthRedirects(app, { auth, serverUrl: serverUrl(), appUrl: appUrl() })` mounts both, after `/healthz` and before the static handler. Always, because a provider can be paired while the server runs.

| Route | What it is |
|---|---|
| `GET /api/auth/oidc-pairing/sign-in/:providerId` | Where a login button links to (`oidcSignInUrl`) |
| `GET /api/auth/sso/callback/:providerId` | Where the provider sends the browser back (`oidcRedirectUri`) |

It hands each request to `auth.handler` on `SERVER_URL`'s origin, whatever host the request named, and carries the cookies and redirect back. A failure logs `[auth] OIDC sign_in_failed:` and redirects to `/login?error=sign_in_failed`. Nothing else of better-auth's is mounted.

## Who may pair: auth/admin.ts

```ts
export async function mayChangeSignIn(db: DB, userId: string | null, gate: SetupGate): Promise<boolean> {
  if (userId !== null && (await isAdmin(db, userId))) {
    return true;
  }
  if (await hasUsers(db)) {
    return false;
  }
  return gate.isAdmitted() || (await pairing.isAdmitted());
}
```

- **Whoever may set the instance up, while there are no accounts; only the admin after.** Otherwise a stranger could point sign-in at a provider of their own and, with accounts linked by address, sign in as anyone. So `hasUsers` is asked before either way in, the pairing window included.
- **The plugin asks `canPair` with a user and nothing else**, so `pairSso` runs the call as the caller: `gate.as(code, () => ctx.auth.api.pairOidcProvider(…))`, and `gate.isAdmitted()` answers for that code inside it. It says nothing about accounts, so `hasUsers` is still asked.
- **In `trusted`, the pairing window admits a caller too** (auth-modes.md, "The pairing window"): `pairing.as(ctx.ip, () => gate.as(code, …))` around the same call. It shuts at the first pairing and at the first account, so it never lets anyone change a paired provider or pair one over an account. It asks `hasAccounts` itself, so a `canPair` that asks it first still can't let a stranger in.
- `claimFirstAdmin` is one `UPDATE … WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_admin)`, so two first sign-ins at once can't both claim it.

## sso/resolvers.ts: the app's GraphQL

```graphql
extend type Query {
  "Readable signed out, so a new instance's login page can offer to set sign-in up."
  ssoSetup: SsoSetup!
}
extend type Mutation {
  pairSso(setupUrl: String!, setupCode: String): SsoSetup!
  unpairSso(providerId: String!): SsoSetup!
}
```

`SsoSetup` has `providers` (id, name, source `PAIRED` or `ENV`, issuer, redirect URI), `canPair` and `maxProviders`. The resolvers call `listOidcProviders`, `pairOidcProvider` and `unpairOidcProvider` with the request's headers, and map the plugin's `APIError`:

| Plugin's code | Error code |
|---|---|
| `NOT_ALLOWED_TO_PAIR` | `FORBIDDEN`. With no accounts, the gate's refusal instead (`setupRefused(gate.refusal(code))`): `WRONG_SETUP_CODE` or `SETUP_WINDOW_CLOSED` |
| `ALREADY_PAIRED`, `TOO_MANY_PROVIDERS` | `CONFLICT` |
| `NO_SUCH_PROVIDER` | `NOT_FOUND` |
| `SET_BY_ENVIRONMENT` | `FORBIDDEN`: changed in the environment |
| `RATE_LIMITED` | `TOO_MANY_REQUESTS` |
| `BAD_URL`, `NOT_A_PROVIDER`, `NO_REGISTRATION`, `EXPIRED`, `REFUSED` | `BAD_USER_INPUT` |

- The plugin's code goes on as `extensions.reason`. Its messages are sentences an operator can act on, and never include the setup token.
- The plugin answers `issuer` only to a caller who may pair; everyone else sees the name.
- `pairSso` calls `throttle` first; signed out, on `AuthFlow.SetUp`, because it is another place to guess the setup code.
- **Leave `ssoSetup`, `pairSso` and `unpairSso` out of `/mcp`**: pairing is a person's decision.

## The app's pages

- The login page renders a plain link per provider in `authConfig.ssoProviders`, to its `signInUrl`: a full-page navigation, absolute, because in development the server is not the app's origin.
- `/auth/sso` reads `?token` and spends it **once** (a ref guard: strict mode runs effects twice), stores the bearer token and replaces the route with `/`. On failure it says the sign-in must be finished within a few minutes and only once, and links to `/login`.
- The setup page, the step after it, and Settings paste a setup URL into `pairSso`.
- **The pairing page** (its path is `graphqlEndpoint`'s `pairPath`, such as `/pair`) is what Heautou opens for an app it found on the LAN: `<app>/pair#setup=<setup URL>&issuer=<issuer>&name=<name>`. The fragment never reaches a server log. It checks the issuer against its discovery document, shows "Pair with <name> at <issuer>?" with a **Pair** button, and sends the setup URL to `pairSso` as the paste does, with the setup code field when the caller isn't the admin and the pairing window is shut. Reading and checking the fragment is cubicecho/better-auth-oidc-pairing#7.

## Testing

The protocol is the package's to test. A server tests what it adds, with no `vi.mock` and no real provider: both suites stand up a fake provider on a loopback port and drive the real app over HTTP.

- **Pairing** (`__tests__/sso/pairing.test.ts`): the button appears in `authConfig` without a restart; each refusal's code and reason; with no accounts, only with the code, or anyone while setup is open and nobody after; only the admin once there is an account, whatever the code; guesses past the budget; the first account is the admin and no other; unpairing; the environment's provider can't be unpaired; no secret in any answer.
- **Sign-in** (`__tests__/http/sso.test.ts`): the flow lands on `/auth/sso?token=…`, and the token swaps once for a session; an existing account signs in by the vouched address; a refused callback goes to `/login?error=`.

## Moving an app off hand-written pairing

Telos-era apps kept one provider in `oidc_settings` and rebuilt better-auth through an `AuthHost`. One commit each:

1. db: `sso_providers`, `users.isAdmin` if missing, `npm run db:generate`, and the table in `SERVER_TABLES`.
2. `createAuth` on `authPreset` and `signInPlugins`. Remove `AuthHost`: `createApp` takes `auth`, and the context carries it.
3. `mountAuthRedirects`, `auth/admin.ts`, `sso/resolvers.ts` and `verifyOidcSignIn`. Delete `sso/pairing.ts`, `sso/settings.ts` and `auth/auth-host.ts`.
4. A boot migration that moves the `oidc_settings` row to `sso_providers` (ethos 6.0.0's `server/src/sso/migrate.ts`), then, a release later, one that drops the table.

**The redirect URI changes** from `/api/auth/callback/oidc` to `/api/auth/sso/callback/<providerId>`, and a provider refuses one it doesn't have. No alias route can hide it: the release notes say so, as a breaking change.
