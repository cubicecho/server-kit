import type { McpHttpRequest } from '@cubicecho/graphql-mcp';
import { toHeaders } from '../http/headers.ts';

/**
 * Reads an MCP request's caller the way /graphql reads its own, so a credential means the same on both doors.
 *
 * @typeParam TContext - The app's GraphQL context.
 * @param contextFor - The factory /graphql uses: headers, and the client's address where there is one.
 * @returns graphql-mcp's `contextFromRequest`.
 */
export function contextFromRequest<TContext>(
  contextFor: (headers: Headers, ip?: string) => Promise<TContext>,
): (request: McpHttpRequest) => Promise<TContext> {
  return (request) => contextFor(toHeaders(request.headers), clientIp(request));
}

/**
 * Reads a client's address.
 *
 * @param request - The MCP request.
 * @returns Express's `ip`, which honors `trust proxy`, or undefined off Express: the socket's may be a proxy's.
 */
function clientIp(request: McpHttpRequest): string | undefined {
  return 'ip' in request && typeof request.ip === 'string' ? request.ip : undefined;
}
