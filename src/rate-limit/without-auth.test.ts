import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('better-auth');
  vi.doUnmock('@cubicecho/better-auth-oidc-pairing');
  vi.resetModules();
});

describe('/rate-limit without the auth peers installed', () => {
  it('loads, and its limiter works', async () => {
    // A server without accounts never installs them: loading either fails the way a missing package does.
    vi.doMock('better-auth', () => {
      throw new Error('better-auth is not installed');
    });
    vi.doMock('@cubicecho/better-auth-oidc-pairing', () => {
      throw new Error('@cubicecho/better-auth-oidc-pairing is not installed');
    });
    vi.resetModules();
    const entry = await import('./index.ts');
    const limiter = entry.createRateLimiter({ maxAttempts: 1 }, () => 0);
    entry.throttle({ limiter, ip: '1' }, 'join');
    expect(() => entry.throttle({ limiter, ip: '1' }, 'join')).toThrow();
  });
});
