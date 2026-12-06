import type { RequestHandler } from 'express';
import { createHostMiddleware, createOriginMiddleware, type GuardRefusal, sendForbidden } from '../http/guards.ts';
import { isPrivateAddress } from './address.ts';
import { type AuthMode, isNetworkTrusted } from './mode.ts';

/**
 * Builds the guard that refuses a client from a public address with 403.
 *
 * @param [reject] - Writes the refusal. `sendForbidden` from `/http` without one.
 * @returns Middleware that passes a request whose `req.ip` is loopback or private.
 *
 * @remarks
 * `req.ip` honors Express's `trust proxy`. Behind a proxy without it, every request comes from the proxy's address,
 * so set `trust proxy` to the proxy, never `true` on a port the internet reaches: a forged `X-Forwarded-For` would
 * pass.
 */
export function createClientAddressMiddleware(reject: GuardRefusal = sendForbidden): RequestHandler {
  return (req, res, next) => {
    const { ip } = req;
    if (ip !== undefined && isPrivateAddress(ip)) {
      next();
      return;
    }
    reject(res, `Client address ${ip ?? '(unknown)'} is not on a private network`);
  };
}

/** What `authModeGuards` builds the guards from. */
export interface AuthModeGuardOptions {
  /** The server's mode. */
  mode: AuthMode;
  /** The server's own names and URLs, read per request, for `createHostMiddleware`. */
  allowedHosts: () => readonly string[];
  /** The origins a browser may call from, read per request, for `createOriginMiddleware`. */
  allowedOrigins: () => readonly string[];
  /** Writes a refusal. `sendForbidden` from `/http` without one. */
  reject?: GuardRefusal;
}

/**
 * The guards a mode needs ahead of every route, as one middleware: none in `secure`; in `trusted` and `off`, the
 * client address, `Host` and `Origin` guards, in that order.
 *
 * @param options - The mode, the server's names and origins, and the refusal.
 * @returns Middleware to `app.use(...)` first, before the doors and the static handler. In `secure` it only calls
 *   `next`, since Express refuses an empty list.
 */
export function authModeGuards({
  mode,
  allowedHosts,
  allowedOrigins,
  reject = sendForbidden,
}: AuthModeGuardOptions): RequestHandler {
  const guards = isNetworkTrusted(mode)
    ? [
        createClientAddressMiddleware(reject),
        createHostMiddleware(allowedHosts, reject),
        createOriginMiddleware(allowedOrigins, reject),
      ]
    : [];
  return (req, res, next) => {
    const run = (index: number): void => {
      const guard = guards[index];
      if (guard === undefined) {
        next();
        return;
      }
      guard(req, res, () => run(index + 1));
    };
    run(0);
  };
}
