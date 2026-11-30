import { describe, expect, it } from 'vitest';
import { ErrorCode } from '../graphql/errors.ts';
import { RATE_LIMIT_DEFAULTS } from './defaults.ts';
import { createRateLimiter, throttle } from './rate-limit.ts';

const MINUTE_MS = 60_000;

describe('createRateLimiter', () => {
  it('refuses past the budget, says when to come back, and lets the key through after', () => {
    let clock = 0;
    const limiter = createRateLimiter({ maxAttempts: 2, windowMinutes: 1 }, () => clock);
    limiter.hit('k');
    clock = 10_000;
    limiter.hit('k');
    const refusal = { extensions: { code: ErrorCode.TooManyRequests, retryAfter: 50 } };
    expect(() => limiter.hit('k')).toThrow(expect.objectContaining(refusal));
    clock = MINUTE_MS + 1;
    expect(() => limiter.hit('k')).not.toThrow();
  });

  it('records nothing for a refused attempt, on any of its keys', () => {
    const limiter = createRateLimiter({ maxAttempts: 1 }, () => 0);
    limiter.hit('a');
    expect(() => limiter.hit('a', 'b')).toThrow();
    expect(() => limiter.hit('b')).not.toThrow();
  });

  it('keeps the default for a setting the overrides leave out', () => {
    const limiter = createRateLimiter({ windowMinutes: 1 }, () => 0);
    for (let attempt = 0; attempt < RATE_LIMIT_DEFAULTS.maxAttempts; attempt += 1) {
      limiter.hit('k');
    }
    expect(() => limiter.hit('k')).toThrow();
  });
});

describe('throttle', () => {
  it('counts by account across addresses, by address across accounts, and by step', () => {
    const limiter = createRateLimiter({ maxAttempts: 1 }, () => 0);
    throttle({ limiter, ip: '1' }, 'sign-in', 'a@example.com');
    expect(() => throttle({ limiter, ip: '2' }, 'sign-in', 'a@example.com')).toThrow();
    expect(() => throttle({ limiter, ip: '1' }, 'sign-in', 'b@example.com')).toThrow();
    expect(() => throttle({ limiter, ip: '1' }, 'verify')).not.toThrow();
  });
});
