import type { Server } from 'node:http';
import { createHttpHandler } from '@cubicecho/graphql-mcp';
import { DiscoveryMethod, discoverServer } from '@cubicecho/mcp-discovery';
import { ProtocolEra } from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import express from 'express';
import { buildSchema, GraphQLObjectType } from 'graphql';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bearerApiKey } from '../auth/api-keys.ts';
import { authModeGuards } from '../auth-mode/guards.ts';
import { AuthMode } from '../auth-mode/mode.ts';
import { protectedResourceMetadataUrl } from '../http/protected-resource.ts';
import { HttpStatus } from '../http/status.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  contextFromRequest,
  createDiscoverGate,
  createMcpGate,
  isKeylessDiscover,
  JSON_RPC_INTERNAL_ERROR,
  JSON_RPC_REFUSED,
  MODERN_PROTOCOL_VERSION,
  mcpCaller,
  SUPPORTED_PROTOCOL_VERSIONS,
  toolOptions,
} from './index.ts';

/** The test server's key prefix. */
const PREFIX = 'kit_';
/** The one key it accepts. */
const KEY = `${PREFIX}good`;

/** What a test context holds: the caller, or null for nobody. */
interface Context {
  user: string | null;
}

/**
 * The app's factory: its key is `alice`; a key it doesn't know is refused, as an anonymous call is by the permission
 * layer.
 *
 * @param headers - The request's headers.
 * @returns The context.
 */
async function contextFor(headers: Headers): Promise<Context> {
  const key = bearerApiKey(headers, PREFIX);
  return { user: key === KEY ? 'alice' : null };
}

/**
 * A schema whose one field answers with the caller, and refuses nobody.
 *
 * @returns The schema.
 */
function whoami() {
  const schema = buildSchema('type Query { whoami: String! }');
  const query = schema.getQueryType();
  if (query instanceof GraphQLObjectType) {
    const { whoami: field } = query.getFields();
    if (field !== undefined) {
      field.resolve = (_parent, _args, { user }: Context) => {
        if (user === null) {
          throw new Error('Sign in first.');
        }
        return user;
      };
    }
  }
  return schema;
}

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/**
 * Serves a generated door the way an app wires it in a mode: the mode's guards, the discover gate, then the door.
 *
 * @param authMode - The mode.
 * @param [isAnnouncing] - Whether the server announces on the LAN.
 * @returns The door's URL.
 */
async function door(authMode: AuthMode, isAnnouncing = false): Promise<string> {
  const app = express();
  app.use(authModeGuards({ mode: authMode, allowedHosts: () => [], allowedOrigins: () => [] }));
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise<void>((done) => server.once('listening', done));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const url = `http://127.0.0.1:${port}/mcp`;
  const gate = createMcpGate({
    authMode,
    isAnnouncing: () => isAnnouncing,
    isCaller: async (headers) => (await contextFor(headers)).user !== null,
    message: `Send Authorization: Bearer ${PREFIX}….`,
    challenge: { resourceMetadata: protectedResourceMetadataUrl(url) },
  });
  const handler = createHttpHandler({
    ...toolOptions(),
    schema: whoami(),
    name: 'notes',
    contextFromRequest: contextFromRequest(contextFor, { authMode, owner: async () => ({ user: 'owner' }) }),
  });
  app.all('/mcp', express.json(), gate, handler);
  return url;
}

/** Each era a client may speak, and how a client asks for it. */
const ERAS = [
  { era: ProtocolEra.Modern, mode: 'auto' },
  { era: ProtocolEra.Legacy, mode: 'legacy' },
] as const;

// One door and one modern client before any test: loading the SDK and graphql-mcp the first time outlasted the test
// timeout in a full run.
beforeAll(async () => {
  const client = new Client({ name: 'warm', version: '1' }, { versionNegotiation: { mode: 'auto' } });
  await client.connect(new StreamableHTTPClientTransport(new URL(await door(AuthMode.Off))));
  await client.close();
}, 30_000);

describe.each(ERAS)('the off mode on the $era era', ({ era, mode }) => {
  /**
   * Connects a client to a door.
   *
   * @param url - The door.
   * @param [headers] - What the client sends with every request.
   * @returns The client, connected.
   */
  async function connect(url: string, headers: Record<string, string> = {}): Promise<Client> {
    const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
    return client;
  }

  it('connects with no headers and acts as the owner', async () => {
    const client = await connect(await door(AuthMode.Off));
    try {
      expect(client.getProtocolEra()).toBe(era);
      const result = await client.callTool({ name: 'whoami', arguments: {} });
      expect(JSON.stringify(result.content)).toContain('owner');
      expect(result.isError).not.toBe(true);
    } finally {
      await client.close();
    }
  });

  it('still reads a key that is sent, and refuses a bad one', async () => {
    const url = await door(AuthMode.Off);
    const good = await connect(url, { authorization: `Bearer ${KEY}` });
    try {
      expect(JSON.stringify((await good.callTool({ name: 'whoami', arguments: {} })).content)).toContain('alice');
    } finally {
      await good.close();
    }
    const bad = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: `Bearer ${PREFIX}bad` } },
    });
    try {
      await bad.connect(transport);
      const result = await bad.callTool({ name: 'whoami', arguments: {} });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).not.toContain('owner');
    } catch (error) {
      // A modern client asks server/discover first, which the gate refuses for a bad key.
      expect(String(error)).toMatch(/401|Unauthorized/i);
    } finally {
      await bad.close();
    }
  });
});

describe('a keyless server/discover', () => {
  it('is refused in secure, with the challenge', async () => {
    await expect(discoverServer(await door(AuthMode.Secure, true))).rejects.toMatchObject({ status: 401 });
  });

  it('is answered in trusted while the server announces', async () => {
    const found = await discoverServer(await door(AuthMode.Trusted, true));
    expect(found.method).toBe(DiscoveryMethod.Discover);
    expect(found.serverInfo.name).toBe('notes');
  });

  it('is refused in trusted while the server does not announce', async () => {
    await expect(discoverServer(await door(AuthMode.Trusted, false))).rejects.toMatchObject({ status: 401 });
  });

  it('is answered in secure with a valid key, and refused with a bad one', async () => {
    const url = await door(AuthMode.Secure);
    const found = await discoverServer(url, {}, { headers: { authorization: `Bearer ${KEY}` } });
    expect(found.method).toBe(DiscoveryMethod.Discover);
    await expect(discoverServer(url, {}, { headers: { authorization: `Bearer ${PREFIX}bad` } })).rejects.toMatchObject({
      status: 401,
    });
  });

  it('carries WWW-Authenticate when refused, and none in off', async () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: {} });
    const init = { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer x' }, body };
    const secure = await fetch(await door(AuthMode.Secure), init);
    expect(secure.status).toBe(401);
    expect(secure.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/);
    const off = await fetch(await door(AuthMode.Off), init);
    expect(off.status).toBe(401);
    expect(off.headers.get('www-authenticate')).toBeNull();
  });

  it("answers a refusal with the request's own id", async () => {
    const url = await door(AuthMode.Secure);
    for (const id of [7, 'seven']) {
      const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'server/discover', params: {} });
      const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      expect(await answer.json()).toMatchObject({ id });
    }
  });

  it('answers in JSON-RPC, and logs why, when the credential check fails', async () => {
    const log = recordingLogger();
    const app = express();
    const gate = createMcpGate({
      authMode: AuthMode.Secure,
      isAnnouncing: () => false,
      isCaller: async () => {
        throw new Error('database down at db.internal');
      },
      message: 'Send a key.',
      log,
    });
    app.all('/mcp', express.json(), gate, (_request, response) => {
      response.json({ passed: true });
    });
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const body = JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'server/discover', params: {} });
    const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body,
    });
    expect(answer.status).toBe(HttpStatus.InternalServerError);
    const text = await answer.text();
    expect(text).not.toContain('db.internal');
    expect(JSON.parse(text)).toMatchObject({ jsonrpc: '2.0', id: 4, error: { code: JSON_RPC_INTERNAL_ERROR } });
    expect(log.lines).toEqual([
      expect.objectContaining({ level: 'error', message: '[mcp] the credential check failed' }),
    ]);
    expect(log.lines[0]?.fields?.error).toMatchObject({ message: 'database down at db.internal' });
  });

  it('is still built by createDiscoverGate, the old name', () => {
    expect(createDiscoverGate).toBe(createMcpGate);
  });
});

describe('resolveCaller', () => {
  /** What the gate resolves a credential to: the caller's name, or null for a credential that is nobody's. */
  interface Caller {
    name: string;
  }

  /**
   * Serves a door whose gate resolves the caller, and echoes the caller downstream reads off the request.
   *
   * @param resolveCaller - The credential check.
   * @param [authMode] - The mode.
   * @param [isAnnouncing] - Whether the server announces on the LAN.
   * @returns The door's URL.
   */
  async function resolvingDoor(
    resolveCaller: (headers: Headers, ip?: string) => Promise<Caller | null>,
    { authMode = AuthMode.Secure, isAnnouncing = false }: { authMode?: AuthMode; isAnnouncing?: boolean } = {},
  ): Promise<string> {
    const app = express();
    const gate = createMcpGate({
      authMode,
      isAnnouncing: () => isAnnouncing,
      resolveCaller,
      message: 'Send a key.',
    });
    app.all('/mcp', express.json(), gate, (request, response) => {
      response.json({ caller: mcpCaller<Caller>(request) ?? null });
    });
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    return `http://127.0.0.1:${port}/mcp`;
  }

  /** The key lookup the door uses: the one good key is alice, any other key is nobody. */
  const lookup = async (headers: Headers): Promise<Caller | null> => {
    const key = bearerApiKey(headers, PREFIX);
    return key === KEY ? { name: 'alice' } : null;
  };

  it('attaches the caller it resolved, for the door to read without checking again', async () => {
    const url = await resolvingDoor(lookup);
    const answer = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ caller: { name: 'alice' } });
  });

  it("refuses a credential it resolves to null, with the request's id", async () => {
    const url = await resolvingDoor(lookup);
    const answer = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${PREFIX}bad` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list', params: {} }),
    });
    expect(answer.status).toBe(HttpStatus.Unauthorized);
    expect(JSON.parse(await answer.text())).toMatchObject({
      id: 9,
      error: { code: JSON_RPC_REFUSED, message: 'Send a key.' },
    });
  });

  it('logs and answers 500 when the check throws', async () => {
    const log = recordingLogger();
    const app = express();
    const gate = createMcpGate({
      authMode: AuthMode.Secure,
      isAnnouncing: () => false,
      resolveCaller: async () => {
        throw new Error('database down at db.internal');
      },
      message: 'Send a key.',
      log,
    });
    app.all('/mcp', express.json(), gate, (_request, response) => {
      response.json({ passed: true });
    });
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
    });
    expect(answer.status).toBe(HttpStatus.InternalServerError);
    expect(await answer.text()).not.toContain('db.internal');
    expect(log.lines).toEqual([
      expect.objectContaining({ level: 'error', message: '[mcp] the credential check failed' }),
    ]);
  });

  it('refuses an options object that carries both checks, or neither', () => {
    const base = { authMode: AuthMode.Secure, isAnnouncing: () => false, message: 'Send a key.' };
    expect(() => createMcpGate({ ...base, isCaller: async () => true, resolveCaller: async () => null })).toThrow(
      /exactly one of isCaller or resolveCaller/,
    );
    expect(() => createMcpGate(base)).toThrow(/exactly one of isCaller or resolveCaller/);
  });

  it('attaches nothing on a keyless pass in off, and checks a server/discover that carries a credential', async () => {
    const url = await resolvingDoor(lookup, { authMode: AuthMode.Off });
    const keyless = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(keyless.status).toBe(200);
    expect(await keyless.json()).toEqual({ caller: null });
    const bad = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${PREFIX}bad` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'server/discover', params: {} }),
    });
    expect(bad.status).toBe(HttpStatus.Unauthorized);
  });

  it('does not run for a keyless server/discover in trusted while announcing', async () => {
    const resolve = vi.fn(lookup);
    const url = await resolvingDoor(resolve, { authMode: AuthMode.Trusted, isAnnouncing: true });
    const answer = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
        'mcp-method': 'server/discover',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'server/discover',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION } },
      }),
    });
    expect(answer.status).toBe(200);
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('isKeylessDiscover', () => {
  const modern = (method: string) => ({
    method: 'POST',
    url: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': MODERN_PROTOCOL_VERSION,
      'mcp-method': method,
    },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method,
      params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION } },
    },
  });

  it("is mcp-host's: true for a modern server/discover, false for another method or a legacy request", async () => {
    expect(await isKeylessDiscover(modern('server/discover') as never)).toBe(true);
    expect(await isKeylessDiscover(modern('tools/list') as never)).toBe(false);
    const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } };
    expect(await isKeylessDiscover({ method: 'POST', url: '/mcp', headers: {}, body: initialize } as never)).toBe(
      false,
    );
  });
});

/** How a client reports a refusal: modern clients name the status, 2025-era ones quote the gate's message. */
const REFUSED = /401|Unauthorized|Send Authorization/i;

/** What a raw MCP request sends besides its body. */
const POST_HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

/** A 2025-era protocol version the door speaks. */
const LEGACY_VERSION = SUPPORTED_PROTOCOL_VERSIONS.find((version) => version !== MODERN_PROTOCOL_VERSION);

/** The `_meta` a modern request carries. */
const MODERN_META = {
  'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL_VERSION,
  'io.modelcontextprotocol/clientInfo': { name: 'probe', version: '1' },
  'io.modelcontextprotocol/clientCapabilities': {},
};

/** A raw request to the door: its name in a test, how it is sent, and the id its answer should carry. */
interface RawRequest {
  name: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
  id: number | null;
}

/**
 * Builds a POST on the modern era.
 *
 * @param method - The JSON-RPC method.
 * @param id - Its id, or null for a notification.
 * @returns The request.
 */
function modernPost(method: string, id: number | null): RawRequest {
  const body = { jsonrpc: '2.0', method, params: { _meta: MODERN_META }, ...(id === null ? {} : { id }) };
  const headers = { ...POST_HEADERS, 'mcp-protocol-version': MODERN_PROTOCOL_VERSION, 'mcp-method': method };
  return { name: `a modern ${method}`, method: 'POST', headers, body, id };
}

/** Every kind of request a client may send the door on either era, besides `server/discover`. */
const REQUESTS: RawRequest[] = [
  {
    name: 'a 2025-era initialize',
    method: 'POST',
    headers: POST_HEADERS,
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: LEGACY_VERSION, capabilities: {}, clientInfo: { name: 'probe', version: '1' } },
    },
    id: 1,
  },
  {
    name: 'a 2025-era tools/list',
    method: 'POST',
    headers: POST_HEADERS,
    body: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    id: 2,
  },
  {
    name: 'a 2025-era notification',
    method: 'POST',
    headers: POST_HEADERS,
    body: { jsonrpc: '2.0', method: 'notifications/initialized' },
    id: null,
  },
  {
    name: 'a batch',
    method: 'POST',
    headers: POST_HEADERS,
    body: [{ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }],
    id: null,
  },
  modernPost('tools/list', 4),
  modernPost('tools/call', 5),
  modernPost('notifications/cancelled', null),
  { name: 'a GET', method: 'GET', headers: { accept: 'text/event-stream' }, id: null },
  { name: 'a DELETE', method: 'DELETE', headers: {}, id: null },
];

/**
 * Sends a raw request to the door.
 *
 * @param url - The door.
 * @param request - What to send.
 * @param [authorization] - The Authorization header, if any.
 * @returns The answer.
 */
function send(url: string, request: RawRequest, authorization?: string): Promise<Response> {
  const headers = authorization === undefined ? request.headers : { ...request.headers, authorization };
  const body = request.body === undefined ? undefined : JSON.stringify(request.body);
  return fetch(url, { method: request.method, headers, body });
}

describe('every request', () => {
  it.each(REQUESTS)('is refused without a key in secure, with the challenge and its id: $name', async (request) => {
    const answer = await send(await door(AuthMode.Secure, true), request);
    expect(answer.status).toBe(HttpStatus.Unauthorized);
    expect(answer.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/);
    const text = await answer.text();
    expect(text).not.toContain('whoami');
    expect(JSON.parse(text)).toMatchObject({ jsonrpc: '2.0', id: request.id, error: { code: JSON_RPC_REFUSED } });
  });

  it.each(REQUESTS)('is refused with a bad key in secure: $name', async (request) => {
    const answer = await send(await door(AuthMode.Secure), request, `Bearer ${PREFIX}bad`);
    expect(answer.status).toBe(HttpStatus.Unauthorized);
  });

  it.each(REQUESTS)('reaches the door with a valid key in secure: $name', async (request) => {
    const answer = await send(await door(AuthMode.Secure), request, `Bearer ${KEY}`);
    expect(answer.status).not.toBe(HttpStatus.Unauthorized);
  });

  it.each(REQUESTS)('is refused without a key in trusted, even while announcing: $name', async (request) => {
    const answer = await send(await door(AuthMode.Trusted, true), request);
    expect(answer.status).toBe(HttpStatus.Unauthorized);
    expect(answer.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/);
  });

  it.each(REQUESTS)('reaches the door with a valid key in trusted: $name', async (request) => {
    const answer = await send(await door(AuthMode.Trusted, true), request, `Bearer ${KEY}`);
    expect(answer.status).not.toBe(HttpStatus.Unauthorized);
  });

  it.each(REQUESTS)('reaches the door without a key in off, with no challenge: $name', async (request) => {
    const answer = await send(await door(AuthMode.Off), request);
    expect(answer.status).not.toBe(HttpStatus.Unauthorized);
    expect(answer.headers.get('www-authenticate')).toBeNull();
  });
});

describe.each(ERAS)('a real client on the $era era', ({ era, mode }) => {
  /**
   * Makes a client that is not connected yet.
   *
   * @returns The client.
   */
  const client = () => new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode } });

  /**
   * Makes the transport to a door.
   *
   * @param url - The door.
   * @param [headers] - What the client sends with every request.
   * @returns The transport.
   */
  const transport = (url: string, headers: Record<string, string> = {}) =>
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } });

  it('cannot connect without a key in secure, even while announcing', async () => {
    const keyless = client();
    try {
      await expect(keyless.connect(transport(await door(AuthMode.Secure, true)))).rejects.toThrow(REFUSED);
    } finally {
      await keyless.close();
    }
  });

  it('lists and calls tools with a key in secure', async () => {
    const keyed = client();
    try {
      await keyed.connect(transport(await door(AuthMode.Secure), { authorization: `Bearer ${KEY}` }));
      expect(keyed.getProtocolEra()).toBe(era);
      expect((await keyed.listTools()).tools.map(({ name }) => name)).toEqual(['whoami']);
      expect(JSON.stringify((await keyed.callTool({ name: 'whoami', arguments: {} })).content)).toContain('alice');
    } finally {
      await keyed.close();
    }
  });

  it('cannot list tools without a key in trusted, even while announcing', async () => {
    const keyless = client();
    const connecting = keyless.connect(transport(await door(AuthMode.Trusted, true)));
    try {
      // A modern client's server/discover is answered keylessly while announcing, so it connects; a 2025-era one is
      // refused at initialize. Either way it learns nothing of the tools.
      if (era === ProtocolEra.Modern) {
        await connecting;
        await expect(keyless.listTools()).rejects.toThrow(REFUSED);
      } else {
        await expect(connecting).rejects.toThrow(REFUSED);
      }
    } finally {
      await keyless.close();
    }
  });
});
