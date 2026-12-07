import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { assertInstanceName } from '@cubicecho/discovery-core/mdns';
import { graphqlDiscoveryMiddleware } from '@cubicecho/graphql-mdns-discovery';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthMode } from '../auth-mode/mode.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import { type Announcement, createLanAdvertiser, discoveryNames, graphqlEndpoint, type ProviderDoor } from './index.ts';

const names = discoveryNames({ app: 'shop', title: 'Shop', host: 'NAS Box' });

describe('discoveryNames', () => {
  it('names a server the same way for every app', () => {
    expect(names.slug).toBe('nas-box');
    expect(names.instance).toBe('Shop on NAS Box');
    expect(names.serviceName('api')).toBe('io.github.cubicecho.shop.nas-box/api');
    expect(names.repository).toEqual({ url: 'https://github.com/cubicecho/shop', source: 'github' });
  });

  it('keeps the instance name to one DNS label, so mDNS can announce it', () => {
    const host = 'a-rather-long-machine-name.with-a-subdomain.example.internal';
    const { instance } = discoveryNames({ app: 'shop', title: 'Shop', host });
    expect(instance).not.toContain('.');
    expect(Buffer.byteLength(instance, 'utf8')).toBeLessThanOrEqual(63);
    expect(instance).toMatch(/^Shop on a-rather-long-machine-name-with-a-subdomain-.*~[0-9a-f]{6}$/);
    expect(() => assertInstanceName(instance)).not.toThrow();
    expect(discoveryNames({ app: 'shop', title: 'Shop', host: 'nas.lan' }).instance).toBe('Shop on nas-lan');
  });

  it('takes another repository', () => {
    const repository = { url: 'https://example.com/shop', source: 'gitlab' };
    expect(discoveryNames({ app: 'shop', title: 'Shop', repository }).repository).toBe(repository);
  });
});

describe('the GraphQL services document, served', () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    const app = express();
    app.use(graphqlDiscoveryMiddleware(() => [graphqlEndpoint(names, { version: '1.2.3', auth: 'Bearer <key>' })]));
    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /**
   * Reads a JSON document.
   *
   * @param path - Its path on the server.
   * @returns The body.
   */
  async function read(path: string) {
    const response = await fetch(`${base}${path}`);
    expect(response.status).toBe(200);
    return response.json();
  }

  it('lists the GraphQL API under the server names, with its URL and header', async () => {
    const { services } = await read('/.well-known/graphql-services.json');
    expect(services).toEqual([
      expect.objectContaining({
        name: 'io.github.cubicecho.shop.nas-box/graphql',
        title: 'Shop on NAS Box',
        version: '1.2.3',
        endpoint: expect.objectContaining({ url: `${base}/graphql` }),
        headers: [{ name: 'Authorization', description: 'Bearer <key>', isRequired: true, isSecret: true }],
      }),
    ]);
  });

  it('lets fields add to and win over the rest', async () => {
    const entry = graphqlEndpoint(names, {
      path: '/api',
      endpoint: 'api',
      fields: ({ origin }) => ({ title: 'Shop API', schemaUrl: `${origin}/api/schema.graphql` }),
    });
    const service = await entry.service({ origin: 'http://x', endpointUrl: 'http://x/api', request: {} as never });
    expect(entry.path).toBe('/api');
    expect(service).toEqual({
      name: 'io.github.cubicecho.shop.nas-box/api',
      title: 'Shop API',
      schemaUrl: 'http://x/api/schema.graphql',
    });
  });
});

describe('graphqlEndpoint in the off auth mode', () => {
  it('lists no headers and says auth: none', async () => {
    const entry = graphqlEndpoint(names, { auth: 'Bearer <key>', authMode: AuthMode.Off });
    const service = await entry.service({ origin: 'http://x', endpointUrl: 'http://x/graphql', request: {} as never });
    expect(service).not.toHaveProperty('headers');
    expect(service).toMatchObject({ auth: 'none' });
  });
});

describe('graphqlEndpoint with a pairing page', () => {
  const context = { origin: 'http://nas.lan:4000', endpointUrl: 'http://nas.lan:4000/graphql', request: {} as never };

  it('says where the pairing page is, on the origin the client reached', async () => {
    const service = await graphqlEndpoint(names, { pairPath: '/pair' }).service(context);
    expect(service).toMatchObject({ pairing: { url: 'http://nas.lan:4000/pair' } });
  });

  it('says nothing about pairing without a pairPath, or in the off auth mode', async () => {
    expect(await graphqlEndpoint(names).service(context)).not.toHaveProperty('pairing');
    const off = graphqlEndpoint(names, { pairPath: '/pair', authMode: AuthMode.Off });
    expect(await off.service(context)).not.toHaveProperty('pairing');
  });

  it('refuses a pairPath that would leave the server', () => {
    for (const pairPath of [
      'pair',
      '//evil.example/pair',
      '/\\evil.example',
      'https://evil.example/pair',
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
    ]) {
      expect(() => graphqlEndpoint(names, { pairPath })).toThrow(TypeError);
    }
  });
});

describe('createLanAdvertiser', () => {
  /**
   * An advertiser whose announcements are recorded instead of sent.
   *
   * @param state - The switch and the MCP path, which a test changes.
   * @param state.on - Whether announcing is wanted.
   * @param state.mcpPath - Where the MCP door is, if there is one.
   * @param state.mcpRequiredHeaders - The header names the MCP door needs.
   * @param state.provider - The OpenAI-compatible endpoint, if there is one.
   * @param state.authMode - The server's auth mode.
   * @returns The advertiser, what was started, and each stop.
   */
  function recorded(state: {
    on: boolean;
    mcpPath?: string;
    mcpRequiredHeaders?: string[];
    provider?: ProviderDoor;
    authMode?: AuthMode;
  }) {
    const started: string[] = [];
    const announced: Announcement[] = [];
    const stop = vi.fn(async () => undefined);
    const record = (type: string) => async (announcement: Announcement) => {
      started.push(`${type} ${announcement.name}:${announcement.port}${announcement.path}`);
      announced.push(announcement);
      return { stop } as never;
    };
    const log = recordingLogger();
    const advertiser = createLanAdvertiser({
      isWanted: () => state.on,
      options: () => ({
        name: names.instance,
        port: 4000,
        mcpPath: state.mcpPath,
        mcpRequiredHeaders: state.mcpRequiredHeaders,
        provider: state.provider,
        authMode: state.authMode,
      }),
      log,
      announce: { graphql: record('graphql'), mcp: record('mcp'), provider: record('provider') },
    });
    return { advertiser, started, announced, stop, log };
  }

  it('announces nothing while the switch is off', async () => {
    const { advertiser, started } = recorded({ on: false, mcpPath: '/mcp' });
    await advertiser.sync();
    expect(started).toEqual([]);
  });

  it('announces only GraphQL when there is no MCP door', async () => {
    const { advertiser, started } = recorded({ on: true });
    await advertiser.sync();
    expect(started).toEqual(['graphql Shop on NAS Box:4000/graphql']);
  });

  it('announces both under one name and port, and stops both', async () => {
    const state = { on: true, mcpPath: '/mcp' };
    const { advertiser, started, stop, log } = recorded(state);
    await advertiser.sync();
    expect(started.sort()).toEqual(['graphql Shop on NAS Box:4000/graphql', 'mcp Shop on NAS Box:4000/mcp']);
    expect(log.lines.map(({ level, fields }) => `${level} ${fields?.service}`).sort()).toEqual([
      'info GraphQL',
      'info MCP',
    ]);
    expect(log.lines.map(({ message }) => message.split(':')[0]).sort()).toEqual(['GraphQL', 'MCP']);
    state.on = false;
    await advertiser.sync();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('names the headers the MCP door needs in its announcement only', async () => {
    const { advertiser, announced } = recorded({ on: true, mcpPath: '/mcp', mcpRequiredHeaders: ['Authorization'] });
    await advertiser.sync();
    const byPath = Object.fromEntries(announced.map((one) => [one.path, one.requiredHeaders]));
    expect(byPath).toEqual({ '/graphql': undefined, '/mcp': ['Authorization'] });
  });

  it('warns of a responder that fails after the announcement, with the error', async () => {
    const { advertiser, announced, log } = recorded({ on: true });
    await advertiser.sync();
    log.lines.length = 0;
    const failure = new Error('socket closed');
    announced[0]?.onError?.(failure);
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: 'GraphQL: LAN discovery: the responder failed',
        fields: { service: 'GraphQL', error: expect.objectContaining({ name: 'Error', message: 'socket closed' }) },
      },
    ]);
  });

  it('announces an OpenAI-compatible endpoint under the same name and port', async () => {
    const provider: ProviderDoor = { path: '/v1', kind: 'agents', requiredHeaders: ['Authorization'], apis: ['x'] };
    const { advertiser, started, announced, stop, log } = recorded({ on: true, provider });
    await advertiser.sync();
    expect(started.sort()).toEqual(['graphql Shop on NAS Box:4000/graphql', 'provider Shop on NAS Box:4000/v1']);
    expect(announced.find((one) => one.path === '/v1')).toMatchObject({
      kind: 'agents',
      apis: ['x'],
      requiredHeaders: ['Authorization'],
    });
    expect(log.lines.map(({ level, fields }) => `${level} ${fields?.service}`).sort()).toEqual([
      'info GraphQL',
      'info Provider',
    ]);
    await advertiser.close();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('announces a provider alone when graphqlPath is null', async () => {
    const log = recordingLogger();
    const started: string[] = [];
    const record = (type: string) => async (announcement: Announcement) => {
      started.push(`${type} ${announcement.path}`);
      return { stop: async () => undefined } as never;
    };
    const advertiser = createLanAdvertiser({
      isWanted: () => true,
      options: () => ({ name: names.instance, port: 4000, graphqlPath: null, provider: { kind: 'agents' } }),
      log,
      announce: { graphql: record('graphql'), provider: record('provider') },
    });
    await advertiser.sync();
    expect(started).toEqual(['provider undefined']);
    expect(log.lines.map(({ fields }) => fields?.service)).toEqual(['Provider']);
  });

  it('names no provider headers in the off auth mode', async () => {
    const { advertiser, announced } = recorded({
      on: true,
      provider: { kind: 'models', requiredHeaders: ['Authorization'] },
      authMode: AuthMode.Off,
    });
    await advertiser.sync();
    expect(announced.map((one) => one.requiredHeaders)).toEqual([undefined, undefined]);
  });

  it('names no headers in the off auth mode', async () => {
    const { advertiser, announced } = recorded({
      on: true,
      mcpPath: '/mcp',
      mcpRequiredHeaders: ['Authorization'],
      authMode: AuthMode.Off,
    });
    await advertiser.sync();
    expect(announced.map((one) => one.requiredHeaders)).toEqual([undefined, undefined]);
  });

  it('stops both on close', async () => {
    const { advertiser, stop } = recorded({ on: true, mcpPath: '/mcp' });
    await advertiser.sync();
    await advertiser.close();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('announces nothing again once closed', async () => {
    const { advertiser, started, stop } = recorded({ on: true, mcpPath: '/mcp' });
    await advertiser.sync();
    await advertiser.close();
    await advertiser.sync();
    expect(started).toHaveLength(2);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('keeps the error out of the message when a start fails', async () => {
    const log = recordingLogger();
    const advertiser = createLanAdvertiser({
      isWanted: () => true,
      options: () => ({ name: names.instance, port: 4000 }),
      log,
      announce: {
        graphql: async () => {
          throw new Error('name taken by 10.0.0.9');
        },
      },
    });
    await advertiser.sync();
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: 'GraphQL: LAN discovery: could not advertise',
        fields: { service: 'GraphQL', error: expect.objectContaining({ message: 'name taken by 10.0.0.9' }) },
      },
    ]);
  });
});

describe('createLanAdvertiser without mcp-discovery', () => {
  it('logs how to install it and still announces GraphQL', async () => {
    vi.resetModules();
    vi.doMock('@cubicecho/mcp-discovery/mdns', () => {
      throw new Error('Cannot find package');
    });
    const { createLanAdvertiser: fresh } = await import('./advertiser.ts');
    const log = recordingLogger();
    const graphql = vi.fn(async () => ({ stop: async () => undefined }) as never);
    const advertiser = fresh({
      isWanted: () => true,
      options: () => ({ name: 'Shop on nas', port: 4000, mcpPath: '/mcp' }),
      log,
      announce: { graphql },
    });
    await advertiser.sync();
    expect(graphql).toHaveBeenCalledOnce();
    const [failed] = log.lines.filter(({ level }) => level === 'warn');
    expect(failed).toMatchObject({
      message: 'MCP: LAN discovery: could not advertise',
      fields: { service: 'MCP' },
    });
    expect(failed?.fields?.error).toMatchObject({
      message: expect.stringContaining('npm install @cubicecho/mcp-discovery'),
    });
    expect(log.lines.filter(({ level }) => level === 'warn')).toHaveLength(1);
    vi.doUnmock('@cubicecho/mcp-discovery/mdns');
  });
});

describe('createLanAdvertiser through mcp-discovery', () => {
  it('hands mcp-discovery the path, TLS and header names', async () => {
    vi.resetModules();
    const advertise = vi.fn(async () => ({ stop: async () => undefined }));
    vi.doMock('@cubicecho/mcp-discovery/mdns', () => ({ advertise }));
    const { createLanAdvertiser: fresh } = await import('./advertiser.ts');
    const advertiser = fresh({
      isWanted: () => true,
      options: () => ({
        name: 'Shop on nas',
        port: 4000,
        mcpPath: '/mcp',
        mcpRequiredHeaders: ['X-Api-Key'],
        tls: true,
      }),
      log: recordingLogger(),
      announce: { graphql: async () => ({ stop: async () => undefined }) as never },
    });
    await advertiser.sync();
    expect(advertise).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Shop on nas',
        port: 4000,
        path: '/mcp',
        tls: true,
        requiredHeaders: ['X-Api-Key'],
      }),
    );
    await advertiser.close();
    vi.doUnmock('@cubicecho/mcp-discovery/mdns');
  });
});

describe('createLanAdvertiser without provider-discovery', () => {
  it('logs how to install it and still announces GraphQL', async () => {
    vi.resetModules();
    vi.doMock('@cubicecho/provider-discovery/mdns', () => {
      throw new Error('Cannot find package');
    });
    const { createLanAdvertiser: fresh } = await import('./advertiser.ts');
    const log = recordingLogger();
    const graphql = vi.fn(async () => ({ stop: async () => undefined }) as never);
    const advertiser = fresh({
      isWanted: () => true,
      options: () => ({ name: 'Shop on nas', port: 4000, provider: { kind: 'models' } }),
      log,
      announce: { graphql },
    });
    await advertiser.sync();
    expect(graphql).toHaveBeenCalledOnce();
    const warnings = log.lines.filter(({ level }) => level === 'warn');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      message: 'Provider: LAN discovery: could not advertise',
      fields: { service: 'Provider' },
    });
    expect(warnings[0]?.fields?.error).toMatchObject({
      message: expect.stringContaining('npm install @cubicecho/provider-discovery'),
    });
    vi.doUnmock('@cubicecho/provider-discovery/mdns');
  });
});

describe('createLanAdvertiser through provider-discovery', () => {
  it('hands provider-discovery the path, TLS, kind, API styles and header names', async () => {
    vi.resetModules();
    const advertise = vi.fn(async () => ({ stop: async () => undefined }));
    vi.doMock('@cubicecho/provider-discovery/mdns', () => ({ advertise }));
    const { createLanAdvertiser: fresh } = await import('./advertiser.ts');
    const advertiser = fresh({
      isWanted: () => true,
      options: () => ({
        name: 'Models on nas',
        port: 4000,
        provider: { path: '/v1', kind: 'models', requiredHeaders: ['Authorization'], apis: ['openai-chat'] },
        tls: true,
      }),
      log: recordingLogger(),
      announce: { graphql: async () => ({ stop: async () => undefined }) as never },
    });
    await advertiser.sync();
    expect(advertise).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Models on nas',
        port: 4000,
        path: '/v1',
        tls: true,
        kind: 'models',
        apis: ['openai-chat'],
        requiredHeaders: ['Authorization'],
      }),
    );
    await advertiser.close();
    vi.doUnmock('@cubicecho/provider-discovery/mdns');
  });
});

describe('the discovery entry without graphql-mdns-discovery', () => {
  afterEach(() => {
    vi.doUnmock('@cubicecho/graphql-mdns-discovery');
    vi.doUnmock('@cubicecho/graphql-mdns-discovery/mdns');
    vi.resetModules();
  });

  it('loads, names the server, and announces a provider alone', async () => {
    vi.resetModules();
    const missing = () => {
      throw new Error('Cannot find package');
    };
    vi.doMock('@cubicecho/graphql-mdns-discovery', missing);
    vi.doMock('@cubicecho/graphql-mdns-discovery/mdns', missing);
    const entry = await import('./index.ts');
    expect(entry.discoveryNames({ app: 'agent-router', title: 'Agent Router', host: 'nas' }).instance).toBe(
      'Agent Router on nas',
    );
    const provider = vi.fn(async () => ({ stop: async () => undefined }) as never);
    const log = recordingLogger();
    const advertiser = entry.createLanAdvertiser({
      isWanted: () => true,
      options: () => ({ name: 'Agent Router on nas', port: 4000, graphqlPath: null, provider: { kind: 'agents' } }),
      log,
      announce: { provider },
    });
    await advertiser.sync();
    expect(provider).toHaveBeenCalledOnce();
    expect(log.lines.filter(({ level }) => level === 'warn')).toEqual([]);
    await advertiser.close();
  });

  it('says how to install it when GraphQL is announced', async () => {
    vi.resetModules();
    vi.doMock('@cubicecho/graphql-mdns-discovery/mdns', () => {
      throw new Error('Cannot find package');
    });
    const { createLanAdvertiser: fresh } = await import('./advertiser.ts');
    const log = recordingLogger();
    const advertiser = fresh({ isWanted: () => true, options: () => ({ name: 'Shop on nas', port: 4000 }), log });
    await advertiser.sync();
    expect(log.lines).toEqual([
      expect.objectContaining({
        level: 'warn',
        message: 'GraphQL: LAN discovery: could not advertise',
        fields: expect.objectContaining({
          error: expect.objectContaining({
            message: expect.stringContaining('npm install @cubicecho/graphql-mdns-discovery'),
          }),
        }),
      }),
    ]);
  });
});

describe('the default GraphQL path', () => {
  it("is graphql-mdns-discovery's", async () => {
    const library = await import('@cubicecho/graphql-mdns-discovery');
    const { DEFAULT_GRAPHQL_PATH } = await import('./paths.ts');
    expect(DEFAULT_GRAPHQL_PATH).toBe(library.DEFAULT_GRAPHQL_PATH);
  });
});
