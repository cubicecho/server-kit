import { isKeylessDiscover } from '@cubicecho/mcp-host';
import type { RequestHandler } from 'express';
import { hasCredential } from '../auth-mode/context.ts';
import { AuthMode } from '../auth-mode/mode.ts';
import { toHeaders } from '../http/headers.ts';
import type { BearerChallenge } from '../http/protected-resource.ts';
import { HttpStatus } from '../http/status.ts';
import { isDiscoverRequest, refuseJsonRpc } from './json-rpc.ts';

/** What `createDiscoverGate` decides with. */
export interface DiscoverGateOptions {
  /** The server's mode. */
  authMode: AuthMode;
  /** Whether the server is announcing itself on the LAN right now: the same switch it gives `createLanAdvertiser`. */
  isAnnouncing: () => boolean;
  /**
   * Whether a request's credential is a valid caller's, such as `(await contextFor(headers, ip)).userId !== null`.
   * Read only for a `server/discover` that carries one.
   */
  isCaller: (headers: Headers, ip?: string) => Promise<boolean>;
  /** What a refused client is told, such as `Send Authorization: Bearer notes_….`. */
  message: string;
  /** The door's challenge, from the protected-resource metadata. Never sent in `off`, which serves none. */
  challenge?: BearerChallenge;
  /**
   * The app's better-auth `advanced.cookiePrefix`, so only its own session cookie counts as a credential. Read by the
   * default `isCredentialed` only.
   *
   * @defaultValue `better-auth`, better-auth's own default
   */
  cookiePrefix?: string;
  /**
   * Whether a request carries a credential.
   *
   * @defaultValue `hasCredential` from `/auth-mode`, with `cookiePrefix`
   */
  isCredentialed?: (headers: Headers) => boolean;
}

/**
 * Builds the check in front of a generated `/mcp` door for `server/discover`, which the SDK answers before
 * `contextFromRequest` runs, so without it the door answers anyone.
 *
 * - A request that is not `server/discover` passes: the door's context checks it.
 * - `off`: a keyless one passes; one with a credential passes only when `isCaller` says it is valid.
 * - `trusted`: a modern one (mcp-host's `isKeylessDiscover`) passes while `isAnnouncing()`, with or without a
 *   credential, since it is answered the same either way.
 * - Otherwise a valid credential passes, and the rest get a 401 in JSON-RPC's envelope, with the challenge.
 *
 * @param options - The mode, the announcing switch, the credential check and the refusal.
 * @returns Middleware for the route, after `express.json()`: `app.all('/mcp', express.json(…), gate, handler)`.
 */
export function createDiscoverGate({
  authMode,
  isAnnouncing,
  isCaller,
  message,
  challenge,
  cookiePrefix,
  isCredentialed = (headers) => hasCredential(headers, cookiePrefix),
}: DiscoverGateOptions): RequestHandler {
  return async (req, res, next) => {
    if (isDiscoverRequest(req.body) === false) {
      next();
      return;
    }
    const headers = toHeaders(req.headers);
    const credentialed = isCredentialed(headers);
    const isOpen =
      (authMode === AuthMode.Off && credentialed === false) ||
      (authMode === AuthMode.Trusted && isAnnouncing() && (await isKeylessDiscover(req)));
    if (isOpen || (credentialed && (await isCaller(headers, req.ip)))) {
      next();
      return;
    }
    refuseJsonRpc(res, HttpStatus.Unauthorized, message, authMode === AuthMode.Off ? undefined : challenge);
  };
}
