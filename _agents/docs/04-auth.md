# Auth preset

`@cubicecho/server-kit/auth` has the better-auth options and sign-in plugins every server shares: sessions in Postgres, bearer tokens, emailed links, and OIDC with pairing. The app still calls `betterAuth`, so it adds its own plugins and hooks and keeps exact types.

- [Setting up a new instance](#setting-up-a-new-instance)
- [Links for another device, and recovery](#links-for-another-device-and-recovery)
- [Rate limiting sign-in](#rate-limiting-sign-in)
- [API keys](#api-keys)

How much a server asks of a caller (`secure`, `trusted` or `off`) is `/auth-mode`: 12-auth-mode.md.

```ts
import { apiKey } from '@better-auth/api-key';
import { apiKeyOptions, authPreset, signInPlugins } from '@cubicecho/server-kit/auth';
import { betterAuth } from 'better-auth';

const auth = betterAuth({
  ...authPreset({
    db,
    tables: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
      apikey: apikeys,
      ssoProvider: ssoProviders,
    },
    secret,
    serverUrl,
    appUrl,
  }),
  databaseHooks: { user: { create: { after: (user) => claimFirstAdmin(db, user.id) } } },
  plugins: [
    apiKey({ ...apiKeyOptions({ prefix: 'todo_' }), requireName: true, rateLimit: { enabled: false } }),
    ...signInPlugins({
      appUrl,
      deliver: sendMagicLinkEmail,
      oidc: { clientName: 'Todo', canPair: ({ userId }) => mayPair(userId) },
    }),
  ],
});
```

- Set every `id` column with `id()`: the preset leaves ids to the database.
- OIDC is on by default. A server without it says `oidc: false`, and then needs no `sso_providers` table.
- `deliver: undefined` is an instance that cannot email. `sendsMagicLinks(auth)` says which it is.
- `paths` moves the app's `login`, `verify`, `signedIn` and `link` pages.
- An option after the spread replaces the preset's whole value, so `session: { … }` has to repeat `expiresIn`.
- `/auth` needs three optional peers: `better-auth`, `@better-auth/sso` and `@cubicecho/better-auth-oidc-pairing`. Install all three in the server, with `oidc: false` too.

## Setting up a new instance

An instance with no account is set up through a gate, so that whoever finds it first does not own it. A code is always needed unless the operator opts out.

| `SETUP_CODE` | `OPEN_SETUP` | Who may set it up |
|---|---|---|
| unset | unset | Whoever has the code the server made up, which `setupNotice` puts in the boot log |
| set | any | Whoever has the operator's code |
| unset | `true` | Anyone who can reach it, for `SETUP_DEFAULTS.openMinutes` after it starts |

```ts
import { claimInstance, createSetupGate, isSetUp, setupNotice, setupProblem, signInPlugins, throttle } from '@cubicecho/server-kit/auth';

// preflight: refuse to boot on a short code, or an open setup at a public address.
const problem = setupProblem({ code: setupCode(), open: openSetup(), appUrl });

// boot: one gate per process.
const gate = createSetupGate({ code: setupCode(), open: openSetup(), startedAt });
const plugins = signInPlugins({
  appUrl,
  deliver,
  setup: gate,
  oidc: { clientName: 'Todo', canPair: async ({ userId }) => (userId === null ? mayPairUnowned(gate) : isAdmin(userId)) },
});
if ((await isSetUp(auth)) === false) {
  console.log(`[setup] ${setupNotice(gate)}`);
}

// the setup mutation
throttle({ limiter, ip }, 'setup');
const { token, userId } = await claimInstance(auth, gate, { code, email, name });

// pairing a provider before there is an account: run it as the caller, and canPair asks gate.isAdmitted()
await gate.as(code, () => auth.api.pairOidcProvider({ body: { setupUrl }, headers }));
```

- With `setup`, the first account comes from `claimInstance` or an OIDC provider's callback, and from nothing else. Until then no link is emailed.
- One claim wins, across processes. A claim keeps others out for `SETUP_DEFAULTS.claimSeconds` (60), or `signInPlugins({ claimSeconds })`, should its process die part way. Refusals are `FORBIDDEN` or `CONFLICT` with a `SetupRefusal` as `extensions.reason`. `asSetupRefusal` turns better-auth's own error into the same, and `setupRefused(reason)` builds one for a resolver of the server's own.
- A server for one person refuses the second account in its own `user.create.before`, which runs after the kit's.
- `canPair` has to check that there is no account as well: `gate.isAdmitted()` only says the caller has the code.
- A made-up code is the process's own, so run one process, or set `SETUP_CODE`.
- The claimed address is unverified. `changeEmail` changes it until a link or a provider verifies it, and does nothing for an address another account has.

## Links for another device, and recovery

```ts
import { createSignInLink, signInLinkUrl, spendSignInLink } from '@cubicecho/server-kit/auth';

const { token, expiresAt } = await createSignInLink(auth, userId);
const url = signInLinkUrl(appUrl, token);
const signedIn = await spendSignInLink(auth, token); // null: unknown, used or expired
```

- A link works once, for `signInLinkTtlMinutes`, and is stored as a hash. Its token is in the URL's fragment, which no proxy sees: the page at `AUTH_PATHS.link` reads it and spends it over GraphQL.
- Make one for the caller's own account, from a session and never from an API key. The recovery command is a script in the app that makes one for the owner and prints it.
- Call `throttle` before spending one.

## Rate limiting sign-in

better-auth's own limiter never sees a server-side call, so every sign-in step calls `throttle` first. The limiter is `/rate-limit` (13-rate-limit.md), which `/auth` re-exports.

```ts
import { createRateLimiter, throttle } from '@cubicecho/server-kit/auth';

const limiter = createRateLimiter();
throttle({ limiter, ip: request.ip }, 'sign-in-magic-link', email);
```

It counts by address and by account, each step on its own budget, and throws `TOO_MANY_REQUESTS` with `retryAfter`.

- `createRateLimiter(overrides?)` replaces a member of `RATE_LIMIT_DEFAULTS` (`RateLimitSettings`): `maxAttempts` 5 per `windowMinutes` 15. More in 13-rate-limit.md.
- The lifetimes are `AUTH_DEFAULTS` (`AuthSettings`): `sessionTtlDays` 30 for `authPreset`, `magicLinkTtlMinutes` 15 for `signInPlugins`, and `signInLinkTtlMinutes` 15 for `createSignInLink`.

## API keys

Keys travel as `Authorization: Bearer <prefix>…`, the header sessions use, and each server has a prefix of its own. `x-api-key` is never read.

```ts
import { apiKeyOptions, bearerApiKey, bearerRefusal } from '@cubicecho/server-kit/auth';

apiKey({ ...apiKeyOptions({ prefix: 'todo_' }), enableMetadata: true }); // defaultPrefix and customAPIKeyGetter

const key = bearerApiKey(headers, 'todo_'); // the Bearer value when it starts with todo_, else null
if (key !== null) {
  const { valid, key: found } = await auth.api.verifyApiKey({ body: { key } });
}

// Nobody signed in: say why, when the Bearer value is not one of this server's keys.
const message = bearerRefusal(headers, 'todo_'); // undefined without a Bearer value, or with a todo_ one
```

- The prefix is a lowercase name and an underscore (`API_KEY_PREFIX_PATTERN`), or `apiKeyOptions` throws a `TypeError`.
- The getter returns a Bearer value only when it starts with the prefix, so a session token goes on to the `bearer` plugin, and a key without the prefix (minted before it, or by another server) signs nobody in. better-auth calls it only with `enableSessionForAPIKeys: true`, which makes a key a session everywhere; then session-only operations refuse when `bearerApiKey` is not null.
- better-auth can't tell a stale key from a session that ended, so the refusal's wording is the app's: `bearerRefusal` gives the message, which says to mint a new key.
- `@better-auth/api-key` is the app's own dependency, not a kit peer.
- A refusal for a missing credential on `/mcp` or `/graphql` can carry `WWW-Authenticate: Bearer resource_metadata="…"`, pointing at the server's protected-resource metadata, which names the paired OIDC provider as its authorization server: `mountProtectedResourceMetadata`, `bearerChallenge` and `refuseUnauthorized` in `/http` (06-http.md).
