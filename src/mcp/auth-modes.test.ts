import type { Server } from 'node:http';
import { createHttpHandler } from '@cubicecho/graphql-mcp';
import { DiscoveryMethod, discoverServer } from '@cubicecho/mcp-discovery';
import { ProtocolEra } from '@cubicecho/mcp-host';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import express from 'express';
import { buildSchema, GraphQLObjectType } from 'graphql';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { bearerApiKey } from '../auth/api-keys.ts';
import { authModeGuards } from '../auth-mode/guards.ts';
import { AuthMode } from '../auth-mode/mode.ts';
import { protectedResourceMetadataUrl } from '../http/protected-resource.ts';
import { HttpStatus } from '../http/status.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  contextFromRequest,
  createDiscoverGate,
  isKeylessDiscover,
  JSON_RPC_INTERNAL_ERROR,
  MODERN_PROTOCOL_VERSION,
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
  const gate = createDiscoverGate({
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
    const gate = createDiscoverGate({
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
      expect.objectContaining({ level: 'error', message: '[mcp] server/discover: the credential check failed' }),
    ]);
    expect(log.lines[0]?.fields?.error).toMatchObject({ message: 'database down at db.internal' });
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
