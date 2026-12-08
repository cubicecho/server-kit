# Rate limit

`@cubicecho/server-kit/rate-limit` is a sliding-window rate limiter held in the process, and `throttle`, which counts one attempt by the caller's address and, for a step that names an account, by the account. It loads no auth package, so a server without accounts uses it to limit a route that takes no key. `/auth` exports the same functions, for the sign-in steps (04-auth.md).

```ts
import { createRateLimiter, throttle } from '@cubicecho/server-kit/rate-limit';

const limiter = createRateLimiter({ maxAttempts: 10 });
app.post('/workers/join', (req, res) => {
  throttle({ limiter, ip: req.ip ?? '' }, 'workers-join');
  // …
});
```

- `createRateLimiter(overrides?, now?)` replaces a member of `RATE_LIMIT_DEFAULTS` (`RateLimitSettings`): `maxAttempts` 5 per `windowMinutes` 15, and past `sweepAtKeys` 10,000 keys a hit sweeps out the spent ones. `now` is the clock, for tests.
- `limiter.hit(...keys)` records one attempt against every key, or throws `TOO_MANY_REQUESTS` with `retryAfter` (in seconds) when any of them has used its budget. A refused attempt is not recorded.
- `throttle(context, flow, email?)` hits `<flow>:ip:<ip>`, and `<flow>:email:<email>` when an address is given. Each flow has its own budget. `ThrottleContext` is `{ limiter, ip }`.
- The counts live in one process: replicas each keep their own.
- The refusal is a coded GraphQL error (05-graphql.md). A REST route maps it to a status itself.
