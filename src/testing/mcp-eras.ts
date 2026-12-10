import type { Client, ConnectOptions, FetchTarget } from '@cubicecho/mcp-host/testing';

export type { Client, ConnectOptions, FetchTarget } from '@cubicecho/mcp-host/testing';

/** What an app installs to test an MCP door against both protocol eras. */
const MCP_HOST = '@cubicecho/mcp-host';

/** What mcp-host's testing entry loads at runtime, beside mcp-host itself. */
const MCP_CLIENT = '@modelcontextprotocol/client';

/** The two eras `bothEras` returns: one entry per era, its name and the connect that pins it. */
export type McpEras = typeof import('@cubicecho/mcp-host/testing')['BOTH_ERAS'];

/**
 * Loads mcp-host's testing entry, which the era helpers wrap. Loaded on first use, not with the entry, so an app that
 * uses only the other checks need not install mcp-host.
 *
 * @returns mcp-host's testing module.
 */
async function mcpHostTesting(): Promise<typeof import('@cubicecho/mcp-host/testing')> {
  try {
    return await import('@cubicecho/mcp-host/testing');
  } catch (cause) {
    throw new Error(
      `Testing an MCP door against both eras needs ${MCP_HOST} and its peer ${MCP_CLIENT}: npm install ${MCP_HOST} ${MCP_CLIENT}`,
      { cause },
    );
  }
}

/**
 * The two protocol eras, for `describe.each(await bothEras())` over one suite: each entry is an era's name and the
 * connect that pins it, so one suite proves a refusal envelope both eras parse.
 *
 * @returns mcp-host's `BOTH_ERAS`.
 */
export async function bothEras(): Promise<McpEras> {
  const { BOTH_ERAS } = await mcpHostTesting();
  return BOTH_ERAS;
}

/**
 * Connects a real SDK client to a handler in-process, on the 2026-07-28 era. No port is opened.
 *
 * @param target - The handler: an `McpHostHandler`, or anything with the same `fetch` face.
 * @param [options] - Headers and URL.
 * @returns A connected client. Close it when done.
 */
export async function connectModern(target: FetchTarget, options?: ConnectOptions): Promise<Client> {
  const { connectModern: connect } = await mcpHostTesting();
  return connect(target, options);
}

/**
 * The old name for `connectModern`.
 *
 * @deprecated Use `connectModern`, which names the era as `ProtocolEra.Modern` does.
 */
export async function connectLatest(target: FetchTarget, options?: ConnectOptions): Promise<Client> {
  return connectModern(target, options);
}
