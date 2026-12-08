# Auth: better-auth through the kit

How a server signs people in with `/auth`: the preset, setting up a new instance, links for another device, better-auth served as GraphQL, the throttle and API keys.

**Contents:** [Decisions](#decisions-dont-re-litigate) · [Files](#files) · [auth/better-auth.ts](#authbetter-authts) ·
[Setting up a new instance](#setting-up-a-new-instance) · [Getting back in](#getting-back-in-another-device-and-recovery) ·
[auth/endpoints.ts](#authendpointsts-better-auths-endpoints-as-graphql) · [authConfig](#authresolversts-authconfig) ·
[Email](#authemailts) · [Rate limiting sign-in](#rate-limiting-sign-in) · [Context](#context) · [API keys](#api-keys) ·
[The secret](#the-secret) · [Tests that hold the decisions](#tests-that-hold-the-decisions) ·
[Bringing older auth up to this](#bringing-older-auth-up-to-this)

OIDC sign-in and pairing build on this file and are in sso.md. Reference implementations: `cubicecho/s3-artifacts-mcp` for setup, device links and recovery; `cubicecho/ethos` (`server/src/auth/`) for what is served and tested.

## Decisions (don't re-litigate)

| Concern | Choice |
|---|---|
| Users, accounts, verifications, sessions | Postgres through `authPreset`, ids from the column default (database.md). The session **token** is better-auth's own random string |
| **Sessions** | **In Postgres**, no `secondaryStorage`. A restart signs nobody out, and replicas share them. They last `AUTH_DEFAULTS.sessionTtlDays` (30): there is no password to fall back on |
| Transport | `Authorization: Bearer <token>` (the `bearer` plugin). No cookies, except the OIDC state cookie |
| **Sign-in methods** | **A link or a provider, never a password.** Links when `SMTP_URL` is set, OIDC when a provider is set or paired, and a one-time link from a signed-in device or the recovery command. **No setting lets an address alone sign in, and no link is ever logged** |
| **The first account** | The setup page, with a code, or an OIDC provider. Nothing else |
| Roles | A service has `admin` and `user`; an app has one admin flag (sso.md) |
| Local run modes | None of this. A bin or a daemon trusts the OS user (the `cubicecho-backend` skill's service.md) |
| API surface | better-auth's endpoints served as GraphQL by `@cubicecho/graphql-better-auth`. Its REST routes are not mounted |
| Machine callers | `@better-auth/api-key` keys sent as `Authorization: Bearer <prefix>…`, with a prefix per server (`notes_`). `x-api-key` is never read |
| Brute force | The kit's `throttle`, first in every sign-in operation. better-auth's limiter only runs on its REST router |

Why no passwords: a self-hosted server has no one to run password resets, and a password is one more secret to leak. A link proves the inbox, and a provider proves the account.

## Files

```
server/src/auth/
  better-auth.ts   # createAuth(db, opts): authPreset, signInPlugins and the server's own plugins
  endpoints.ts     # applyBetterAuthExtension: better-auth's endpoints as GraphQL, with our `around`s
  resolvers.ts     # applyAuthExtension: authConfig, setUp, createSignInLink, spendSignInLink
  email.ts         # sendMagicLinkEmail (nodemailer over SMTP_URL)
  recovery.ts      # recoveryLink: what server/src/recover.ts prints
  admin.ts         # isAdmin, claimFirstAdmin, hasUsers, mayChangeSignIn (sso.md)
```

A server with its own `rate-limit.ts`, `throttle.ts` or `auth-host.ts` deletes them: the first two are the kit's, and the instance is never rebuilt.

## auth/better-auth.ts

`createAuth` takes the db and anything with a side effect as arguments, so tests build the real auth against PGlite and capture links. The server calls `betterAuth` itself, so its own plugins and hooks are in view and `auth.api` keeps exact types.

```ts
import { authPreset, createSetupGate, type MagicLink, type SetupGate, signInPlugins } from '@cubicecho/server-kit/auth';
import { betterAuth } from 'better-auth';

/** Overrides for tests. Production uses the defaults. */
export interface AuthOptions {
  /** What better-auth signs with. @defaultValue `authSecret()` */
  secret?: string;
  /** Delivers a sign-in link. Tests capture it. @defaultValue `sendMagicLinkEmail` with SMTP, none without */
  sendMagicLink?: (link: MagicLink) => Promise<void>;
  /** The environment's OIDC provider, or null for none. Only index.ts passes it (sso.md). */
  pinned?: OidcConfig | null;
  /** How an instance with no account is set up. @defaultValue one with a code nobody is told */
  setupGate?: SetupGate;
}

/**
 * Builds the better-auth instance. Server code calls `auth.api.*`; none of its REST routes are mounted.
 *
 * @param db - The database sessions and pending links are kept in.
 * @param [options] - Test overrides.
 * @returns The auth instance, and its setup gate.
 */
export function createAuth(
  db: DB,
  { secret = authSecret(), sendMagicLink, pinned, setupGate = createSetupGate({ open: false, startedAt: new Date() }) }: AuthOptions = {},
) {
  const smtpDelivery = smtpConfigured() ? sendMagicLinkEmail : undefined;
  const auth = betterAuth({
    ...authPreset({
      db,
      tables: { user: users, session: sessions, account: accounts, verification: verifications, ssoProvider: ssoProviders },
      secret,
      serverUrl: serverUrl(),
      appUrl: appUrl(),
    }),
    databaseHooks: { user: { create: { after: async (user) => claimFirstAdmin(db, user.id) } } },
    plugins: [
      ...signInPlugins({
        appUrl: appUrl(),
        deliver: sendMagicLink ?? smtpDelivery,
        setup: setupGate,
        oidc: {
          clientName: '<App>',
          canPair: ({ userId }) => mayChangeSignIn(db, userId, setupGate),
          ...(pinned === undefined ? {} : { pinned }),
        },
      }),
    ],
  });
  // With the instance whose first account it decides, so a page is never told about another gate.
  return Object.assign(auth, { setupGate });
}

/** The better-auth instance `createAuth` builds. */
export type Auth = ReturnType<typeof createAuth>;

/** @returns The user id a request's session belongs to, or null. */
export async function sessionUserId(auth: Auth, headers: Headers): Promise<string | null> {
  const session = await auth.api.getSession({ headers });
  return session?.user.id ?? null;
}
```

- `createAuth` has no written return type: `auth.api`'s type is built from the plugin list. Keep the plugins one array literal, with `signInPlugins` spread into it.
- **An option after the preset's spread replaces the preset's whole value**, so a `session: { … }` of your own repeats `expiresIn`. Never add `emailAndPassword`.
- Lifetimes and page paths are `AUTH_DEFAULTS` and `AUTH_PATHS`; override through `sessionTtlDays`, `magicLinkTtlMinutes` or `paths`. How long a setup claim keeps others out is `SETUP_DEFAULTS.claimSeconds`, overridden by `signInPlugins({ claimSeconds })`.
- `secret`, `sendMagicLink` and `pinned` are dependencies, not settings, so they stay in `AuthOptions`.
- `sendsMagicLinks(auth)` reads the instance, not `SMTP_URL`, so a test's captured links count as on.
- `better-auth`, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing` are the server's own dependencies, all three even with `oidc: false`.
- The instance travels on the context (`ctx.auth`). No module imports a global `auth`.

## Setting up a new instance

Every server is self-hosted, so the first start ends on a setup page, not in a container's log. **A code is needed by default**, because whoever sets an instance up owns it.

| `SETUP_CODE` | `OPEN_SETUP` | Who may set up an instance with no account |
|---|---|---|
| set | any | Whoever has the operator's code. What a quickstart compose file requires |
| unset | unset | Whoever has the code the server made up at this start, which `setupNotice` logs while there is no account |
| unset | `true` | Anyone who can reach it, for `SETUP_DEFAULTS.openMinutes` (15) after a start. For a network nobody else reaches, and what `.env.example` sets for development |

```ts
// preflight.ts, inside an `if` on either variable: the import brings all of better-auth.
const problem = setupProblem({ code: setupCode(), open: openSetup(), appUrl: configuredAppUrl() });
if (problem !== undefined) {
  fatal(problem);
}

// auth/resolvers.ts
fields.setUp.resolve = async (_parent, args: { email: string; code?: string | null }, context: Context) => {
  throttle(context, AuthFlow.SetUp);
  const email = parseOrThrow(emailInput, args.email);
  return claimInstance(context.auth, context.auth.setupGate, { code: args.code ?? null, email, name: nameFor(email) });
};
```

- **The plugin `signInPlugins({ setup })` adds holds the first account to one caller, across processes**, and refuses every other way of making it: until there is an account no link is emailed or spent. An OIDC provider may make the first account too (sso.md).
- **Once there is an account the variables do nothing.** Neither ever signs anyone in to an account that exists.
- **`authConfig.setup`** is `{ needsCode, codeIsInLog, endsAt }`, or null once there is an account. It never says the code.
- **Every place that takes the code shares `AuthFlow.SetUp`'s budget**: `setUp`, and `pairSso` signed out.
- **The address is unverified**, so the page asks for it twice, and `changeEmail` (on in the preset) fixes a typo until a link or provider verifies it.
- After the claim the page offers to pair a provider. Skipping is allowed, and says how to get back in.
- **An empty database is a new instance**, so a reset opens setup again. A made-up code is the process's own, so several replicas need `SETUP_CODE`.
- A server for one person refuses the second account in its own `user.create.before`, which runs after the kit's.

## Getting back in: another device, and recovery

With no SMTP and no provider, a session is the only thing a person has. Every server has both:

- **Settings: "Sign in on another device".** `createSignInLink(auth, userId)` (from a session, for the caller's own account, never from an API key) answers `{ token, expiresAt }`; the page shows `signInLinkUrl(appUrl, token)` once, as text and a QR code. `/auth/link` takes the token out of the address bar and spends it over GraphQL with `spendSignInLink`, throttled.
- **`server/src/recover.ts`**, run as `docker exec <container> node server/src/recover.ts`: prints the same link for the owner or first admin. It makes no account. Whoever can run it can already read the database and the secret.

A link works once, for 15 minutes, and is stored as a hash. Its token is in the URL's fragment, which no server or proxy is sent. **There are no invites**: another person joins through a provider or an emailed link.

## auth/endpoints.ts: better-auth's endpoints as GraphQL

`@cubicecho/graphql-better-auth` reads the endpoints off an auth instance and serves them as typed fields, so a better-auth upgrade moves the API with it. What the server adds goes in each operation's `around`.

```ts
import { applyBetterAuthGraphQL, betterAuthGraphQL, type OperationOptions } from '@cubicecho/graphql-better-auth';
import { asSetupRefusal, sendsMagicLinks, throttle } from '@cubicecho/server-kit/auth';
import { badInput, parseOrThrow } from '@cubicecho/server-kit/graphql';
import { GraphQLError, type GraphQLSchema } from 'graphql';

/** The better-auth endpoints served, by name. An allowlist. */
export const BETTER_AUTH_OPERATIONS = [
  'signInMagicLink', 'magicLinkVerify', 'verifyOidcSignIn',
  'getSession', 'listSessions', 'signOut', 'revokeSession', 'revokeSessions', 'revokeOtherSessions',
];

/** The sign-in steps that are throttled. Each has its own budget. */
export const AuthFlow = {
  SetUp: 'setup',
  SignInMagicLink: 'sign-in-magic-link',
  MagicLinkVerify: 'magic-link-verify',
  VerifyOidcSignIn: 'verify-oidc-sign-in',
  SpendSignInLink: 'spend-sign-in-link',
  PairSso: 'pair-sso',
} as const;

const BAD_LINK = 'Invalid or expired sign-in link.';

/**
 * Runs a token-spending call, and answers any refusal with one message: BAD_USER_INPUT, never the
 * UNAUTHENTICATED better-auth's 401 maps to, which is what the client drops its session on.
 */
async function refusedAs(next: () => Promise<unknown>, message: string): Promise<unknown> {
  try {
    return await next();
  } catch (error) {
    throw error instanceof GraphQLError ? badInput(message) : error;
  }
}

const signInMagicLink: OperationOptions<Context> = {
  omitArgs: ['name', 'metadata', 'callbackURL', 'newUserCallbackURL', 'errorCallbackURL'],
  around: async (call, next) => {
    const normalized = String(call.body.email).toLowerCase().trim();
    throttle(call.context, AuthFlow.SignInMagicLink, normalized);
    const email = parseOrThrow(emailInput, normalized);
    if (sendsMagicLinks(call.context.auth) === false) {
      throw badInput('This instance cannot email sign-in links. Use a provider, or a link from a device that is signed in.');
    }
    call.body.email = email;
    call.body.name = nameFor(email);
    try {
      return await next();
    } catch (error) {
      // Nothing is emailed before the instance is set up.
      throw asSetupRefusal(error);
    }
  },
};

const magicLinkVerify: OperationOptions<Context> = {
  around: (call, next) => {
    // By IP alone: until the token verifies there is no address to count against.
    throttle(call.context, AuthFlow.MagicLinkVerify);
    if (sendsMagicLinks(call.context.auth) === false) {
      throw badInput(BAD_LINK);
    }
    return refusedAs(next, BAD_LINK);
  },
};

const verifyOidcSignIn: OperationOptions<Context> = {
  around: (call, next) => {
    throttle(call.context, AuthFlow.VerifyOidcSignIn);
    return refusedAs(next, 'Invalid or expired sign-in. Sign in again.');
  },
};

/** Signing out with no session is `success: false`, not an error. */
const signOut: OperationOptions<Context> = {
  omitArgs: ['callbackURL', 'disableRedirect', 'state'],
  around: async (call, next) =>
    (await sessionUserId(call.context.auth, call.context.headers)) === null ? { success: false } : next(),
};

export function applyBetterAuthExtension(schema: GraphQLSchema, db: DB): GraphQLSchema {
  // Described from an instance that always has the magic-link plugin, so the fields don't depend on SMTP_URL.
  // It leaves `pinned` out, so it never touches the environment's provider row.
  const describing = createAuth(db, { sendMagicLink: async () => {} });
  const built = betterAuthGraphQL<Context>(describing, {
    include: BETTER_AUTH_OPERATIONS,
    auth: (context) => context.auth,
    headers: (context) => context.headers,
    operations: { signInMagicLink, magicLinkVerify, verifyOidcSignIn, signOut },
  });
  return applyBetterAuthGraphQL(schema, built);
}
```

- **`include` is an allowlist.** A new plugin's endpoints are served only once named here.
- **The schema is described once, from a fixed instance**, so the SDL and client types don't change with the environment. A field whose plugin is off at runtime refuses in its `around`.
- **Refusals of a token are `BAD_USER_INPUT`, never `UNAUTHENTICATED`.** Everything else goes through the package's `toGraphQLError`: the code from the HTTP status, better-auth's own code in `extensions.authCode`.
- A client that already calls `verifyOneTimeToken` keeps that name with the package's `fieldName` option.
- `getSession` and `listSessions` answer with session tokens, so `/mcp` excludes them (mcp.md).
- **Never mount `/api/auth/{*any}`.** The only better-auth paths served over HTTP are the two OIDC redirects (sso.md).

## auth/resolvers.ts: authConfig

```graphql
"Which ways of signing in this instance offers, so the sign-in page shows only those."
type AuthConfig {
  "The instance can email sign-in links."
  magicLink: Boolean!
  "How an instance with no account is set up. Null once it has one."
  setup: InstanceSetup
  "The OIDC providers to sign in with, one button each. Empty when none."
  ssoProviders: [SsoProvider!]!
}
extend type Query { authConfig: AuthConfig! }
```

`magicLink` is `sendsMagicLinks(ctx.auth)`; `ssoProviders` is `listOidcProviders` with each one's `signInUrl` (sso.md). There is no `me` field: the client reads its profile through the generated `users` query, scoped to its own row. `applyAuthExtension`, `applyBetterAuthExtension` and `applySsoExtension` go in build-schema.ts's extension chain.

## auth/email.ts

`sendMagicLinkEmail({ email, url })` sends through `SMTP_URL` (a nodemailer connection URL), from `SMTP_FROM` or `<app>@` the host of `APP_URL`, and says the link works once for `AUTH_DEFAULTS.magicLinkTtlMinutes` minutes. The link and token are never logged and never in a response.

- **nodemailer ^10 is an optional dependency**, imported inside `sendMagicLinkEmail`, so an instance with no SMTP never loads it. Preflight imports it when `SMTP_URL` is set and refuses to start without it.
- **`SMTP_URL` needs `APP_URL`**, which preflight checks. A server that takes its address from the request would email a link pointing wherever the requester chose.

## Rate limiting sign-in

better-auth's limiter runs in its REST router. A `ctx.auth.api.*` call never passes through it, so **none of the GraphQL fields are limited by it**.

- Call `throttle(context, flow, email?)` **first** in every sign-in `around`, in `setUp`, `spendSignInLink` and `pairSso`, before any lookup or email, so a refused attempt costs nothing.
- It counts by address and by account, each flow on its own budget of `RATE_LIMIT_DEFAULTS` (5 in 15 minutes), and throws `TOO_MANY_REQUESTS` with `retryAfter`. Steps with no address yet count by IP alone.
- Normalize the address (lowercase, trimmed) before throttling, or casings each get a budget.
- `ctx.ip` is Express's `req.ip`, the real client only when `TRUST_PROXY` matches the proxy in front. If it's wrong, every client shares the proxy's address and one budget.
- The limiter is a dependency: `createApp({ limiter })` defaults it to `createRateLimiter()`, and tests pass `createRateLimiter({ maxAttempts: 2 }, now)`. Replicas each keep their own counts, which is acceptable for sign-in.
- A server without accounts imports the same limiter from `/rate-limit`, which loads no auth package, to limit a route that takes no key.

## Context

`createContextFactory` in core/context.ts builds every request's context, for `/graphql` and `/mcp` alike, so there is one place a caller is read:

```ts
export function createContextFactory({ db, auth, pubsub, limiter }: ContextDeps): ContextFactory {
  return async (headers, ip = UNKNOWN_IP) => ({
    db, auth, pubsub, limiter, headers, ip,
    userId: await sessionUserId(auth, headers),
    loaders: createLoaders(db),
  });
}
```

Resolvers call `requireAuth(ctx)` (graphql.md), never read `ctx.userId` directly, and never take a user id from an argument. In a service, a Bearer value with the server's prefix (`bearerApiKey`) is read as a key first, then any other Bearer value as a session, and the context carries `caller` (`CALLER_USER` or `CALLER_AGENT`), `role` and `keyId` (the `cubicecho-backend` skill's service.md, "Identity").

## API keys

```ts
// Minted server-side (no headers) so server-only fields can be set. The plugin's default
// per-key rate limit (10 a day) starves anything that polls. No days means no expiry.
const created = await ctx.auth.api.createApiKey({
  body: { userId, name, metadata: { kind: CALLER_AGENT }, rateLimitEnabled: false, expiresIn: days ? days * SECONDS_PER_DAY : undefined },
});
// The only time the plaintext exists. Only its hash is stored.
return created.key;
```

- Add `apiKey({ ...apiKeyOptions({ prefix: API_KEY_PREFIX }), enableMetadata: true })` beside `...signInPlugins(...)`, and `apikey: apikeys` to the preset's `tables`. Keep it on `storage: 'database'`. `API_KEY_PREFIX` is the server's own name and an underscore (`notes_`, `engrafo_`), named once in its defaults: it tells its keys from session tokens and from other servers' keys.
- **Keys arrive as `Authorization: Bearer <prefix>…`**, the header sessions use. `apiKeyOptions` sets `defaultPrefix` and a `customAPIKeyGetter` that reads the Bearer value only when it carries the prefix, so a session token still reaches the `bearer` plugin. The context reads the key with `bearerApiKey(headers, API_KEY_PREFIX)` and checks it with `auth.api.verifyApiKey`. `x-api-key` is not read anywhere.
- **A key without the prefix is refused**: one minted before the prefix, or another server's, signs nobody in. When neither a session nor a key came of a request, answer `UNAUTHENTICATED` with `bearerRefusal(headers, API_KEY_PREFIX)` as the message when it gives one: it tells the operator to mint a new key.
- better-auth calls the getter only with `enableSessionForAPIKeys: true`, which makes a key a session to `getSession` and every better-auth endpoint. Turn it on only if the server wants that, and then make every session-only operation (key management, device links, sign-in changes) refuse when `bearerApiKey(headers, API_KEY_PREFIX)` is not null. Off, the getter is unused and the context's `bearerApiKey` read is the only one.
- Key management is a hand-written mutation, not a served endpoint, and is allowed **only from a session**, so a leaked key can't mint its successor.
- **A key belongs to a person.** List, rename and revoke are Drizzle reads and deletes on `apikeys` scoped by `referenceId`; someone else's key is `NOT_FOUND`, and a service's admin may see all. Deleting the row revokes it.
- **A key has no admin rights, even an admin's.** An admin operation an agent needs is a named scope an admin grants.
- **The 401 for a missing credential points at the server's protected-resource metadata** (`WWW-Authenticate: Bearer resource_metadata="…"`), which names the paired provider as its authorization server: mcp.md, "The 401 and protected-resource metadata".
- Every credential a service accepts works on every door it is meant for: test a key against `/graphql` and `/mcp`. Metadata may be double-encoded JSON in some plugin versions; parse defensively.

## The secret

core/config.ts has `DEV_SECRET` (used when `BETTER_AUTH_SECRET` is unset, so development needs no `.env` entry), `PLACEHOLDER_SECRET` (what `.env.example` ships), and `describeWeakSecret(secret)`, which answers why a secret must not sign production tokens: unset, a published default, or shorter than `SECRET_DEFAULTS.minSecretLength` (32). In production preflight refuses with `BETTER_AUTH_SECRET <reason>. Set a strong random value: generate one with \`openssl rand -hex 32\`.`

`APP_URL` is where links point; `SERVER_URL` is where the OIDC redirects live (sso.md). Log both at boot. With an account and no SMTP or provider, say at boot how to get in: a signed-in device, or the recovery command.

## Tests that hold the decisions

The preset's own tests cover ids, hashed links and the absence of passwords. A server's auth test covers what it could override:

- a session made by signing in is a row in `sessions`, and gone after `signOut`
- `auth.options.emailAndPassword` is undefined, and no GraphQL answer has `set-cookie`
- each throttled operation refuses past its budget (testing.md)
- `setUp` with no code, a wrong one and the right one; a second `setUp`; several at once, with one winner
- nothing is emailed before setup, and the code is in no answer
- a device link signs in once and needs a session; `recoveryLink` makes no account

## Bringing older auth up to this

One commit each: sessions to Postgres (drop `secondaryStorage`), then `authPreset` and `signInPlugins`, then endpoints.ts replacing hand-written `signIn`/`verifyMagicLink` mutations (the client's operations renamed in the same commit), then `throttle`, then setup, device links and recovery, then dropping `emailAndPassword` once links or a provider are in place.

**API keys move to `Authorization: Bearer` with a prefix** (the kit release that added `apiKeyOptions`; breaking for every key holder, with no window where `x-api-key` still works):

1. Pick the prefix: the server's name in lowercase and an underscore (`notes_`), never one another server uses. Keep the one it already mints with, if any, so its keys go on working.
2. Spread `apiKeyOptions({ prefix })` into `apiKey(...)`, read keys with `bearerApiKey` on `/graphql` and `/mcp` alike, and delete every read of `x-api-key`. Refuse with `bearerRefusal`'s message.
3. Keys minted without the prefix stop working. Say so in the release notes: each holder mints a new key (Settings → API keys) and revokes the old one.
4. Clients change their config from `x-api-key: <key>` to `Authorization: Bearer <prefix>…`, e.g. `claude mcp add --transport http notes https://notes.example.com/mcp --header "Authorization: Bearer notes_…"`. Update every snippet the app shows for copying.

**`SECURE_LOCAL_NET` and `EXPOSE_MAGIC_LINK` are gone.** The first is now the `off` auth mode ([auth-modes.md](auth-modes.md)); the second handed a link to whoever asked. A server that still reads them drops both in the release that adds setup, device links and recovery (breaking: someone with no provider or SMTP needs the recovery command), and preflight warns while either is set. Hand-written pairing moves as sso.md says.
