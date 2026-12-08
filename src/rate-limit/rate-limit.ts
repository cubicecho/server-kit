import { MS_PER_MINUTE, MS_PER_SECOND, SECONDS_PER_MINUTE } from '../consts.ts';
import { rateLimited } from '../graphql/errors.ts';
import { withDefaults } from '../settings.ts';
import { RATE_LIMIT_DEFAULTS, type RateLimitSettings } from './defaults.ts';

/** Sliding-window counter, in process. */
export interface RateLimiter {
  /**
   * Records one attempt against every key, or throws `TOO_MANY_REQUESTS` when any of them has
   * used its budget. A refused attempt is not recorded, so hammering a closed door does not keep it closed.
   */
  hit(...keys: string[]): void;
}

/**
 * Builds a limiter that holds its counts in this process.
 *
 * @param [overrides] - Settings that replace the defaults.
 * @param [now] - The clock, in milliseconds since the epoch. Tests pass their own.
 * @returns The limiter.
 */
export function createRateLimiter(
  overrides: Partial<RateLimitSettings> = {},
  now: () => number = Date.now,
): RateLimiter {
  const { maxAttempts, windowMinutes, sweepAtKeys } = withDefaults(RATE_LIMIT_DEFAULTS, overrides);
  const windowMs = windowMinutes * MS_PER_MINUTE;
  /** When each key was last let through, oldest first. */
  const attempts = new Map<string, number[]>();

  const recent = (key: string, at: number): number[] =>
    (attempts.get(key) ?? []).filter((attempt) => attempt + windowMs > at);

  // The map would otherwise keep every address ever probed.
  const sweep = (at: number): void => {
    for (const key of attempts.keys()) {
      if (recent(key, at).length === 0) {
        attempts.delete(key);
      }
    }
  };

  return {
    hit(...keys: string[]): void {
      const at = now();
      const live = keys.map((key) => ({ key, times: recent(key, at) }));
      // The oldest attempt is the next to leave the window. Wait for the slowest key.
      const oldest = live.filter(({ times }) => times.length >= maxAttempts).map(({ times }) => times[0] ?? at);
      if (oldest.length > 0) {
        const retryAfter = Math.ceil((Math.max(...oldest) + windowMs - at) / MS_PER_SECOND);
        const minutes = Math.ceil(retryAfter / SECONDS_PER_MINUTE);
        throw rateLimited(
          `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
          retryAfter,
        );
      }
      for (const { key, times } of live) {
        attempts.set(key, [...times, at]);
      }
      if (attempts.size > sweepAtKeys) {
        sweep(at);
      }
    },
  };
}

/** What throttling needs of a request's context. */
export interface ThrottleContext {
  limiter: RateLimiter;
  /** Client address, from Express's `req.ip`. */
  ip: string;
}

/**
 * Counts one attempt, by the caller's address and by the account when the step names one.
 *
 * @param context - The request's limiter and client address.
 * @param flow - Which step this is, such as a sign-in step or a route. Each has its own budget.
 * @param [email] - The normalized address, for a step that names an account.
 * @throws TOO_MANY_REQUESTS once either has used its budget.
 */
export function throttle(context: ThrottleContext, flow: string, email?: string): void {
  const keys = [`${flow}:ip:${context.ip}`];
  if (email !== undefined) {
    keys.push(`${flow}:email:${email}`);
  }
  context.limiter.hit(...keys);
}
