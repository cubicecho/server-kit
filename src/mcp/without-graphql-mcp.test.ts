import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { HttpStatus } from '../http/status.ts';

// A server with only a stateless door never installs graphql-mcp: loading it fails the way a missing package does.
vi.mock('@cubicecho/graphql-mcp', () => {
  throw new Error('@cubicecho/graphql-mcp is not installed');
});

describe('/mcp without graphql-mcp installed', () => {
  it('loads, and its stateless-door parts work', async () => {
    const mcp = await import('./index.ts');
    expect(mcp.MODERN_PROTOCOL_VERSION).toEqual(expect.any(String));
    expect(typeof mcp.createMcpHttpHandler).toBe('function');
    expect(mcp.isDiscoverRequest({ jsonrpc: '2.0', id: 1, method: 'server/discover' })).toBe(true);

    const calls = new mcp.McpCalls();
    const call = calls.start('k', 1);
    calls.cancel('k', 1);
    expect(call.signal.aborted).toBe(true);

    const questions = new mcp.McpQuestions();
    expect(questions.isAsking('run')).toBe(false);

    const sent: unknown[] = [];
    const response = {
      status: () => response,
      json: (body: unknown) => sent.push(body),
    } as unknown as Response;
    mcp.refuseJsonRpc(response, HttpStatus.Unauthorized, 'no key');
    expect(sent).toEqual([{ jsonrpc: '2.0', error: { code: mcp.JSON_RPC_REFUSED, message: 'no key' }, id: null }]);

    expect(mcp.toolOptions().mutationHints).toBe('byName');
  });
});
