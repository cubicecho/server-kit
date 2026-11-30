# Auth preset

`@cubicecho/server-kit/auth` has the better-auth options and sign-in plugins every server shares: sessions in Postgres, bearer tokens, emailed links, and OIDC with pairing. The app still calls `betterAuth`, so it adds its own plugins and hooks and keeps exact types.

```ts
import { apiKey } from '@better-auth/api-key';
import { authPreset, signInPlugins } from '@cubicecho/server-kit/auth';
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
    apiKey({ defaultPrefix: 'todo_', requireName: true, rateLimit: { enabled: false } }),
    ...signInPlugins({
      appUrl,
      deliver: sendMagicLinkEmail,
      oidc: { clientName: 'Todo', canPair: ({ userId }) => mayPair(userId) },
    }),
  ],
});
```

- Set every `id` column with `id()`: the preset leaves ids to the database.
- `deliver: undefined` is an instance that cannot email. `sendsMagicLinks(auth)` says which it is.
- `paths` moves the app's `login`, `verify` and `signedIn` pages.
- An option after the spread replaces the preset's whole value, so `session: { … }` has to repeat `expiresIn`.
- `@better-auth/sso` and `better-auth` are peers: install both in the server.
