import { isKeylessDiscover } from '@cubicecho/mcp-host';
import type { Request, RequestHandler } from 'express';
import { hasCredential } from '../auth-mode/context.ts';
import { AuthMode } from '../auth-mode/mode.ts';
import { toHeaders } from '../http/headers.ts';
import type { BearerChallenge } from '../http/protected-resource.ts';
import { HttpStatus } from '../http/status.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import {
  answerJsonRpcError,
  isDiscoverRequest,
  JSON_RPC_INTERNAL_ERROR,
  jsonRpcIdOf,
  refuseJsonRpc,
} from './json-rpc.ts';

/** What a client is told when the gate could not check its credential. Never the cause, which is logged. */
const CHECK_FAILED = 'Could not check the credential. Try again.';

/** What `createMcpGate` decides with. */
export interface McpGateOptions {
  /** The server's mode. */
  authMode: AuthMode;
  /** Whether the server is announcing itself on the LAN right now: the same switch it gives `createLanAdvertiser`. */
  isAnnouncing: () => boolean;
  /**
   * Whether a request's credential is a valid caller's, such as `(await contextFor(headers, ip)).userId !== null`.
   * Read only for a request that carries one.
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
  /**
   * Told why a check failed (`error`), when `isCaller` or the keyless check throws.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/**
 * Builds the key check in front of a generated `/mcp` door. The door reads its context only when a tool is called, so
 * without it `initialize`, `tools/list` and `server/discover` are answered for anyone, and the tool list names every
 * table and field the schema serves.
 *
 * - `secure` and `trusted`: every request needs a valid credential, whatever its method (GET and DELETE too), and a
 *   batch is judged as one request.
 * - `trusted`: the one exception is a modern `server/discover` (mcp-host's `isKeylessDiscover`), which passes while
 *   `isAnnouncing()`, with or without a credential, since it is answered the same either way.
 * - `off`: everything passes, but a `server/discover` with a credential passes only when `isCaller` says it is valid.
 *   The context checks a credential sent with anything else.
 * - The rest get a 401 in JSON-RPC's envelope, with the challenge.
 *
 * Its answers carry the request's id. A check that throws is logged and answered with a 500 in the same envelope.
 *
 * @param options - The mode, the announcing switch, the credential check, the refusal and where a failure goes.
 * @returns Middleware for the route, after `express.json()`: `app.all('/mcp', express.json(…), gate, handler)`.
 */
export function createMcpGate({
  authMode,
  isAnnouncing,
  isCaller,
  message,
  challenge,
  cookiePrefix,
  isCredentialed = (headers) => hasCredential(headers, cookiePrefix),
  log = consoleLogger,
}: McpGateOptions): RequestHandler {
  /**
   * Says whether a request may reach the door.
   *
   * @param req - The request.
   * @returns true when it passes.
   */
  const isPassing = async (req: Request): Promise<boolean> => {
    const headers = toHeaders(req.headers);
    const credentialed = isCredentialed(headers);
    const isOpen =
      (authMode === AuthMode.Off && (credentialed === false || isDiscoverRequest(req.body) === false)) ||
      (authMode === AuthMode.Trusted && isAnnouncing() && (await isKeylessDiscover(req)));
    return isOpen || (credentialed && (await isCaller(headers, req.ip)));
  };

  return async (req, res, next) => {
    const id = jsonRpcIdOf(req.body);
    let passes: boolean;
    try {
      passes = await isPassing(req);
    } catch (error) {
      log.error('[mcp] the credential check failed', { error: serializeError(error) });
      answerJsonRpcError(
        res,
        HttpStatus.InternalServerError,
        { code: JSON_RPC_INTERNAL_ERROR, message: CHECK_FAILED },
        id,
      );
      return;
    }
    if (passes) {
      next();
      return;
    }
    refuseJsonRpc(res, HttpStatus.Unauthorized, message, authMode === AuthMode.Off ? undefined : challenge, id);
  };
}

/** @deprecated Renamed `McpGateOptions`: the gate guards every request now, not only `server/discover`. */
export type DiscoverGateOptions = McpGateOptions;

/** @deprecated Renamed `createMcpGate`: the gate guards every request now, not only `server/discover`. */
export const createDiscoverGate = createMcpGate;
