import {
  isJSONRPCErrorResponse,
  isJSONRPCResultResponse,
  type JSONRPCResponse,
  type RequestId,
} from '@cubicecho/mcp-host';
import type { Response } from 'express';
import { type BearerChallenge, bearerChallenge } from '../http/protected-resource.ts';
import type { HttpStatus } from '../http/status.ts';

/** JSON-RPC's code for a request the server refuses before reading it, as the MCP SDK's own examples use. */
export const JSON_RPC_REFUSED = -32_000;

/** JSON-RPC's code for a request the server could not answer because something on its side failed. */
export const JSON_RPC_INTERNAL_ERROR = -32_603;

/**
 * Answers in JSON-RPC's error envelope, before an MCP server reads the request: a missing key, a method a stateless
 * door has no use for.
 *
 * @param response - The answer.
 * @param status - The HTTP status.
 * @param message - What the client is told.
 * @param [challenge] - For a 401 (or a 403 for scope): sent as `WWW-Authenticate: Bearer resource_metadata="…"`, which
 *   an MCP client starts OAuth discovery from. Leave it out where the server serves no metadata.
 * @param [id] - The request's id, so the client can match the answer to it (`jsonRpcIdOf(req.body)`). Null when it is
 *   not known.
 */
export function refuseJsonRpc(
  response: Response,
  status: HttpStatus,
  message: string,
  challenge?: BearerChallenge,
  id: RequestId | null = null,
): void {
  if (challenge !== undefined) {
    response.set('WWW-Authenticate', bearerChallenge(challenge));
  }
  answerJsonRpcError(response, status, { code: JSON_RPC_REFUSED, message }, id);
}

/**
 * Sends JSON-RPC's error envelope.
 *
 * @param response - The answer.
 * @param status - The HTTP status.
 * @param error - The JSON-RPC error: its code, and what the client is told.
 * @param id - The request's id, or null when it is not known.
 */
export function answerJsonRpcError(
  response: Response,
  status: HttpStatus,
  error: { code: number; message: string },
  id: RequestId | null,
): void {
  response.status(status).json({ jsonrpc: '2.0', error, id });
}

/**
 * Reads a request's JSON-RPC id from its parsed body, for an answer sent before the server reads it.
 *
 * @param body - The parsed body.
 * @returns Its id when it is a string or a number, otherwise null (a batch, a notification, a body that is not JSON-RPC).
 */
export function jsonRpcIdOf(body: unknown): RequestId | null {
  const isObject = typeof body === 'object' && body !== null && Array.isArray(body) === false;
  if (isObject && 'id' in body && (typeof body.id === 'string' || typeof body.id === 'number')) {
    return body.id;
  }
  return null;
}

/** The 2026-07-28 request that asks a server what it is: its protocol versions, capabilities and name. */
const DISCOVER_METHOD = 'server/discover';

/**
 * Whether a request's body asks only for `server/discover`, which a door answers without a key: mDNS sends clients to
 * the door to ask it, before they hold one. Let it past the key check; the server answers it from what it declares.
 *
 * @param body - The parsed body.
 * @returns true for a single JSON-RPC request to `server/discover`, and never for a batch.
 */
export function isDiscoverRequest(body: unknown): boolean {
  const isObject = typeof body === 'object' && body !== null && Array.isArray(body) === false;
  return isObject && 'method' in body && body.method === DISCOVER_METHOD;
}

/**
 * Whether a request's body is a client's JSON-RPC response, which is how it answers a server's question.
 *
 * @param body - The parsed body.
 * @returns true for a result or an error with an id, and never for a request.
 */
export function isJsonRpcResponse(body: unknown): body is JSONRPCResponse {
  return isJSONRPCResultResponse(body) || isJSONRPCErrorResponse(body);
}

/** A call that a cancel can reach: its signal, and how it says it is over. */
export interface TrackedCall {
  /** Aborted when the client cancels the call. */
  signal: AbortSignal;
  /** Forgets the call, once it has been answered. */
  end: () => void;
}

/**
 * The calls a stateless MCP door is answering, by request id. A client's cancel arrives as a request of its own, which
 * a fresh server knows nothing of, so the call is found again here. A client numbers its own requests, so each id is
 * read within a scope: the key or session the call came with.
 *
 * Give each client a scope of its own: the session (a 2025-era client's `Mcp-Session-Id`) where there is one, rather
 * than the key, which several clients may share. Calls that share a scope and an id can't be told apart, so a cancel
 * reaches all of them.
 *
 * This is for 2025-era clients. A 2026-07-28 client cancels a call by ending the HTTP request it was made on, which
 * aborts that request's own signal (`ctx.mcpReq.signal`).
 */
export class McpCalls {
  private readonly calls = new Map<string, Set<AbortController>>();

  /**
   * Starts tracking a call.
   *
   * @param scope - Whose call it is: a cancel from another scope never reaches it.
   * @param requestId - The call's JSON-RPC id.
   * @returns Its signal, and `end`, to call when it has been answered.
   */
  start(scope: string, requestId: RequestId): TrackedCall {
    const key = callKey(scope, requestId);
    const controller = new AbortController();
    const sharing = this.calls.get(key) ?? new Set<AbortController>();
    sharing.add(controller);
    this.calls.set(key, sharing);
    const end = () => {
      sharing.delete(controller);
      const isLast = sharing.size === 0 && this.calls.get(key) === sharing;
      if (isLast) {
        this.calls.delete(key);
      }
    };
    return { signal: controller.signal, end };
  }

  /**
   * Cancels a call, as `notifications/cancelled` asks: every call of that scope with that id.
   *
   * @param scope - Whose cancel it is.
   * @param [requestId] - The call's JSON-RPC id. A cancel without one reaches nothing.
   */
  cancel(scope: string, requestId?: RequestId): void {
    if (requestId === undefined) {
      return;
    }
    for (const controller of this.calls.get(callKey(scope, requestId)) ?? []) {
      controller.abort();
    }
  }
}

/**
 * Names a call across requests.
 *
 * @param scope - Whose call it is.
 * @param requestId - The call's JSON-RPC id.
 * @returns The name: `1` and `"1"` stay apart.
 */
function callKey(scope: string, requestId: RequestId): string {
  return JSON.stringify([scope, requestId]);
}
