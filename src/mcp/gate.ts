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
export interface McpGateOptions<TCaller = unknown> {
  /** The server's mode. */
  authMode: AuthMode;
  /** Whether the server is announcing itself on the LAN right now: the same switch it gives `createLanAdvertiser`. */
  isAnnouncing: () => boolean;
  /**
   * Whether a request's credential is a valid caller's, such as `(await contextFor(headers, ip)).userId !== null`.
   * Read only for a request that carries one. Pass this or `resolveCaller`, exactly one.
   */
  isCaller?: (headers: Headers, ip?: string) => Promise<boolean>;
  /**
   * Resolves a request's credential to the caller it belongs to — the API key's record, say — or null when it is not
   * a valid caller's. Read only for a request that carries one. The value rides on the request as `mcpCaller`, which
   * `mcpCaller` reads, so the door needs no second key check. Pass this or `isCaller`, exactly one.
   */
  resolveCaller?: (headers: Headers, ip?: string) => Promise<TCaller | null>;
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
   * Told why a check failed (`error`), when the credential check or the keyless check throws.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/** What the gate decided about one request: whether it passes, and the caller when `resolveCaller` named one. */
interface Verdict<TCaller> {
  passes: boolean;
  caller?: TCaller;
}

declare global {
  // biome-ignore lint/style/noNamespace: Express declares its Request in this global namespace; merging into it is the only way to extend it.
  namespace Express {
    interface Request {
      /** The caller `createMcpGate`'s `resolveCaller` resolved, for a request the gate passed. Read it with `mcpCaller`. */
      mcpCaller?: unknown;
    }
  }
}

/**
 * Reads the caller `createMcpGate`'s `resolveCaller` resolved, for a request the gate passed.
 *
 * @typeParam TCaller - What the gate's `resolveCaller` resolves.
 * @param request - The request, past the gate.
 * @returns The caller, or undefined when the gate ran no `resolveCaller` for it — a keyless pass, or an `isCaller`
 *   gate — or the request never reached the door.
 */
export function mcpCaller<TCaller>(request: Request): TCaller | undefined {
  return (request as Request & { mcpCaller?: TCaller }).mcpCaller;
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
 * - `off`: everything passes, but a `server/discover` with a credential passes only when the check says it is valid.
 *   The context checks a credential sent with anything else.
 * - The rest get a 401 in JSON-RPC's envelope, with the challenge.
 *
 * The check is `isCaller`, which answers whether the credential is a valid caller's, or `resolveCaller`, which
 * resolves it to the caller itself — pass exactly one. `resolveCaller`'s value rides on the request as `mcpCaller`,
 * which `mcpCaller` reads, so a door that needs who passed reads it instead of verifying the key a second time.
 *
 * Its answers carry the request's id. A check that throws is logged and answered with a 500 in the same envelope.
 *
 * @param options - The mode, the announcing switch, the credential check, the refusal and where a failure goes.
 * @returns Middleware for the route, after `express.json()`: `app.all('/mcp', express.json(…), gate, handler)`.
 */
export function createMcpGate<TCaller = unknown>({
  authMode,
  isAnnouncing,
  isCaller,
  resolveCaller,
  message,
  challenge,
  cookiePrefix,
  isCredentialed = (headers) => hasCredential(headers, cookiePrefix),
  log = consoleLogger,
}: McpGateOptions<TCaller>): RequestHandler {
  if ((isCaller === undefined) === (resolveCaller === undefined)) {
    throw new Error('createMcpGate needs exactly one of isCaller or resolveCaller.');
  }

  /**
   * Says whether a request may reach the door, and who it is when `resolveCaller` named one.
   *
   * @param req - The request.
   * @returns The verdict.
   */
  const decide = async (req: Request): Promise<Verdict<TCaller>> => {
    const headers = toHeaders(req.headers);
    const credentialed = isCredentialed(headers);
    const isOpen =
      (authMode === AuthMode.Off && (credentialed === false || isDiscoverRequest(req.body) === false)) ||
      (authMode === AuthMode.Trusted && isAnnouncing() && (await isKeylessDiscover(req)));
    if (isOpen || credentialed === false) {
      return { passes: isOpen };
    }
    if (resolveCaller !== undefined) {
      const caller = await resolveCaller(headers, req.ip);
      return caller === null ? { passes: false } : { passes: true, caller };
    }
    return { passes: isCaller === undefined ? false : await isCaller(headers, req.ip) };
  };

  return async (req, res, next) => {
    const id = jsonRpcIdOf(req.body);
    let verdict: Verdict<TCaller>;
    try {
      verdict = await decide(req);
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
    if (verdict.passes) {
      if (verdict.caller !== undefined) {
        req.mcpCaller = verdict.caller;
      }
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
