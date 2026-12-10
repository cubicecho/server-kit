import type { Server } from 'node:http';
import { createHttpHandler } from '@cubicecho/graphql-mcp';
import { DiscoveryMethod, discoverServer } from '@cubicecho/mcp-discovery';
import {
  createMcpHttpHandler,
  createMcpServer,
  isLegacyRequest,
  LegacyServing,
  MODERN_PROTOCOL_VERSION,
  ProtocolEra,
} from '@cubicecho/mcp-host';
import {
  type AuthProvider,
  Client,
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
  type OAuthProtectedResourceMetadata,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import express from 'express';
import { buildSchema, GraphQLObjectType } from 'graphql';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearerApiKey } from '../auth/api-keys.ts';
import { mountProtectedResourceMetadata, protectedResourceMetadataUrl } from '../http/protected-resource.ts';
import { HttpStatus } from '../http/status.ts';
import {
  type CallToolResult,
  type ContentBlock,
  contextFromRequest,
  currentNodeRequest,
  isDiscoverRequest,
  type McpHostHandler,
  type McpServer,
  type McpServerFactory,
  type NodeRequest,
  type NodeResponse,
  refuseJsonRpc,
  toolOptions,
} from './index.ts';

/** The inputs drizzle-graphql generates for two related tables. */
const schema = buildSchema(`
  input StringFilter { eq: String }
  input InnerOrder { direction: String }
  input TaskFilters { name: StringFilter, OR: [TaskFilters!], runs: RunListRelationFilter, agent: AgentFilters }
  input RunListRelationFilter { some: RunFilters }
  input RunFilters { status: StringFilter, task: TaskFilters }
  input AgentFilters { endpoint: StringFilter }
  input TaskOrderBy { name: InnerOrder, agent: AgentOrderBy }
  input AgentOrderBy { endpoint: InnerOrder }
  input CreateTaskInput { name: String!, notes: String }
  type Run { id: ID, output: String }
  type Task { id: ID, name: String, runs: [Run!]! }
  interface Item { id: ID }
  type Note implements Item { id: ID, text: String }
  type Folder implements Item { id: ID, owner: Run }
  type Query { tasks(where: TaskFilters, orderBy: TaskOrderBy): [Task!]!, items: [Item!]!, caller: String }
  type Mutation { createTask(values: CreateTaskInput!): Task, deleteTask(id: ID!): Task }
`);

/** The test server's API key prefix. */
const PREFIX = 'kit_';
/** A key the test server accepts. */
const KEY = `${PREFIX}k`;

/** What a test context holds. */
interface Context {
  key: string | null;
  ip: string | undefined;
}

const contextFor = vi.fn(async (headers: Headers, ip?: string): Promise<Context> => {
  return { key: bearerApiKey(headers, PREFIX), ip };
});

/**
 * Answers `caller` with what the context factory read.
 *
 * @returns The schema.
 */
function served() {
  const query = schema.getQueryType();
  if (query instanceof GraphQLObjectType) {
    const { caller } = query.getFields();
    if (caller !== undefined) {
      caller.resolve = (_parent, _args, { key, ip }: Context) => `${key} from ${ip}`;
    }
  }
  return schema;
}

/** Each era a client may speak, and how a client asks for it. */
const ERAS = [
  { era: ProtocolEra.Modern, mode: 'auto' },
  { era: ProtocolEra.Legacy, mode: 'legacy' },
] as const;

describe.each(ERAS)('the MCP helpers, through a real client on the $era era', ({ era, mode }) => {
  let server: Server;
  let client: Client;

  beforeAll(async () => {
    const app = express();
    app.set('trust proxy', 1);
    const handler = createHttpHandler({
      ...toolOptions({ hints: { tasks: 'Every task.', constructor: 'never' } }),
      schema: served(),
      contextFromRequest: contextFromRequest(contextFor),
    });
    app.all('/mcp', express.json(), handler);
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${KEY}`, 'x-forwarded-for': '203.0.113.9' } },
    });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client.close();
    server.closeAllConnections();
    server.close();
  });

  /**
   * Reads one listed tool.
   *
   * @param name - The tool's name.
   * @returns The tool as the listing has it.
   */
  async function tool(name: string) {
    const { tools } = await client.listTools();
    const found = tools.find((one) => one.name === name);
    expect(found).toBeDefined();
    return { json: JSON.stringify(found?.inputSchema), ...found };
  }

  it('speaks the era it was asked for', () => {
    expect(client.getProtocolEra()).toBe(era);
  });

  it('reads the caller from its Bearer key and the address Express trusts', async () => {
    const result = await client.callTool({ name: 'caller', arguments: {} });
    expect(JSON.stringify(result)).toContain(`${KEY} from 203.0.113.9`);
  });

  it("drops filters and orders on other tables, and keeps the table's own", async () => {
    const { json } = await tool('tasks');
    expect(json).toContain('"name"');
    expect(json).toContain('"OR"');
    expect(json).toContain('"direction"');
    expect(json).not.toContain('runs');
    expect(json).not.toContain('agent');
  });

  it('allows null on a write and not on a filter', async () => {
    expect((await tool('create_task')).json).toContain('"null"');
    expect((await tool('tasks')).json).not.toContain('"null"');
  });

  it('selects one level, so a list does not carry its relations', async () => {
    const { tasks } = schema.getQueryType()?.getFields() ?? {};
    if (tasks !== undefined) {
      tasks.resolve = () => [{ id: '1', name: 'n', runs: [{ id: '2', output: 'long' }] }];
    }
    const answer = JSON.stringify(await client.callTool({ name: 'tasks', arguments: {} }));
    expect(answer).toContain('\\"n\\"');
    expect(answer).not.toContain('long');
  });

  it("selects what each implementation of an interface adds, at the kit's depth", async () => {
    const { items } = schema.getQueryType()?.getFields() ?? {};
    if (items !== undefined) {
      items.resolve = () => [
        { __typename: 'Note', id: '3', text: 'note text' },
        { __typename: 'Folder', id: '4', owner: { id: '5', output: 'owner output' } },
      ];
    }
    const answer = JSON.stringify(await client.callTool({ name: 'items', arguments: {} }));
    expect((await tool('items')).description).toContain('... on Note { text }');
    expect(answer).toContain('note text');
    expect(answer).toContain('\\"4\\"');
    expect(answer).not.toContain('owner output');
  });

  it('puts a hint above the description, and only where there is one', async () => {
    expect((await tool('tasks')).description).toMatch(/^Every task\.\n\n/);
    expect((await tool('create_task')).description).not.toContain('never');
  });

  it('marks a create as harmless and a delete as destructive', async () => {
    expect((await tool('create_task')).annotations).toMatchObject({ destructiveHint: false });
    expect((await tool('delete_task')).annotations).toMatchObject({ destructiveHint: true });
  });
});

describe('contextFromRequest', () => {
  it('leaves the address out off Express', async () => {
    contextFor.mockClear();
    const { IncomingMessage } = await import('node:http');
    const { Socket } = await import('node:net');
    const request = new IncomingMessage(new Socket());
    request.headers['set-cookie'] = ['a', 'b'];
    await contextFromRequest(contextFor)(request);
    const [headers, ip] = contextFor.mock.calls.at(0) ?? [];
    expect(headers?.getSetCookie()).toEqual(['a', 'b']);
    expect(ip).toBeUndefined();
  });
});

describe('toolOptions', () => {
  it('takes another depth', () => {
    expect(toolOptions({ selectionDepth: 2 }).selectionDepth).toBe(2);
  });
});

/**
 * Serves an app on a free local port.
 *
 * @param app - The app.
 * @returns The server and its `/mcp` URL.
 */
async function listen(app: express.Express): Promise<{ server: Server; url: string }> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((done) => server.once('listening', done));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { server, url: `http://127.0.0.1:${port}/mcp` };
}

describe('server/discover, without a key', () => {
  it('is answered by a generated door whose context refuses a caller without one', async () => {
    const keyed = async (headers: Headers) => {
      const key = bearerApiKey(headers, PREFIX);
      if (key === null) {
        throw new Error('no key');
      }
      return { key, ip: undefined };
    };
    const app = express();
    app.all(
      '/mcp',
      express.json(),
      createHttpHandler({
        ...toolOptions(),
        schema: served(),
        name: 'shop',
        contextFromRequest: contextFromRequest(keyed),
      }),
    );
    const { server, url } = await listen(app);
    try {
      const found = await discoverServer(url);
      expect(found.method).toBe(DiscoveryMethod.Discover);
      expect(found.protocolVersions).toContain(MODERN_PROTOCOL_VERSION);
      expect(found.serverInfo.name).toBe('shop');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('passes a key check that lets it through with isDiscoverRequest, and nothing else does', async () => {
    const door = createMcpHttpHandler(createMcpServer({ name: 'agents', version: '1', register: () => undefined }));
    const app = express();
    app.all('/mcp', express.json(), (request, response) => {
      const isAllowed = request.get('authorization') === `Bearer ${KEY}` || isDiscoverRequest(request.body);
      if (isAllowed) {
        door(request, response);
        return;
      }
      refuseJsonRpc(response, HttpStatus.Unauthorized, `Send Authorization: Bearer ${PREFIX}….`);
    });
    const { server, url } = await listen(app);
    try {
      const found = await discoverServer(url);
      expect(found.method).toBe(DiscoveryMethod.Discover);
      expect(found.serverInfo.name).toBe('agents');
      const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'legacy' } });
      await expect(client.connect(new StreamableHTTPClientTransport(new URL(url)))).rejects.toThrow();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('reaches a door with its own 2025-era transport only through createMcpHttpHandler', async () => {
    const register = vi.fn();
    const modern = createMcpHttpHandler(
      createMcpServer({ name: 'agents', version: '1', capabilities: { tools: {} }, register }),
      { legacy: LegacyServing.Reject },
    );
    const app = express();
    app.post('/mcp', express.json(), async (request, response) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') {
          headers.set(name, value);
        }
      }
      const asked = new Request(new URL(request.originalUrl, 'http://door'), { method: request.method, headers });
      const isLegacy = await isLegacyRequest(asked, request.body);
      const isAllowed =
        request.get('authorization') === `Bearer ${KEY}` || (isLegacy === false && isDiscoverRequest(request.body));
      if (isAllowed === false) {
        refuseJsonRpc(response, HttpStatus.Unauthorized, `Send Authorization: Bearer ${PREFIX}….`);
        return;
      }
      if (isLegacy) {
        refuseJsonRpc(response, HttpStatus.BadRequest, "The door's own transport.");
        return;
      }
      await modern(request, response);
    });
    const { server, url } = await listen(app);
    try {
      const found = await discoverServer(url);
      expect(found.method).toBe(DiscoveryMethod.Discover);
      expect(found.serverInfo.name).toBe('agents');
      expect(found.capabilities.tools).toBeDefined();
      expect(register).toHaveBeenCalled();
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

describe('isDiscoverRequest', () => {
  it('takes one server/discover request, and never another method, a batch or a response', () => {
    expect(isDiscoverRequest({ jsonrpc: '2.0', id: 1, method: 'server/discover' })).toBe(true);
    expect(isDiscoverRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(false);
    expect(isDiscoverRequest([{ jsonrpc: '2.0', id: 1, method: 'server/discover' }])).toBe(false);
    expect(isDiscoverRequest({ jsonrpc: '2.0', id: 1, result: {} })).toBe(false);
    expect(isDiscoverRequest(undefined)).toBe(false);
  });
});

describe("the host's types", () => {
  it('type a hand-written door, so an app need not name the SDK', () => {
    const factory: McpServerFactory = createMcpServer({
      name: 'agents',
      version: '1',
      register: (_server: McpServer) => undefined,
    });
    const handler: McpHostHandler = createMcpHttpHandler(factory);
    const serve = async (request: NodeRequest, response: NodeResponse): Promise<void> => {
      await handler(request, response);
    };
    expect(serve).toBeTypeOf('function');
    const answer: CallToolResult = { content: [{ type: 'text', text: 'done' }] };
    const block: ContentBlock | undefined = answer.content.at(0);
    expect(block?.type).toBe('text');
    expect(currentNodeRequest()).toBeUndefined();
  });
});

describe.each(ERAS)('a refused call on the $era era', ({ mode }) => {
  it('carries WWW-Authenticate, from which an SDK client finds the metadata and comes back with a key', async () => {
    const door = createMcpHttpHandler(createMcpServer({ name: 'agents', version: '1', register: () => undefined }));
    const app = express();
    const { server, url } = await listen(app);
    const serverUrl = new URL(url).origin;
    const resourceMetadata = protectedResourceMetadataUrl(url);
    mountProtectedResourceMetadata(app, {
      serverUrl,
      scopes: ['agents'],
      authorizationServers: () => ['https://heautou.example'],
    });
    app.all('/mcp', express.json(), (request, response) => {
      if (request.get('authorization') === `Bearer ${KEY}`) {
        door(request, response);
        return;
      }
      refuseJsonRpc(response, HttpStatus.Unauthorized, `Send Authorization: Bearer ${PREFIX}….`, {
        resourceMetadata,
        scopes: ['agents'],
      });
    });

    let token: string | undefined;
    const seen: { url?: URL; scope?: string; metadata?: OAuthProtectedResourceMetadata } = {};
    const authProvider: AuthProvider = {
      token: async () => token,
      onUnauthorized: async ({ response, serverUrl: door, fetchFn }) => {
        const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
        seen.url = resourceMetadataUrl;
        seen.scope = scope;
        seen.metadata = await discoverOAuthProtectedResourceMetadata(door, { resourceMetadataUrl }, fetchFn);
        token = KEY;
      },
    };
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { authProvider }));
      expect(seen.url?.href).toBe(`${serverUrl}/.well-known/oauth-protected-resource/mcp`);
      expect(seen.scope).toBe('agents');
      expect(seen.metadata).toEqual({
        resource: url,
        authorization_servers: ['https://heautou.example'],
        scopes_supported: ['agents'],
        bearer_methods_supported: ['header'],
      });
    } finally {
      await client.close();
      server.closeAllConnections();
      server.close();
    }
  });
});
