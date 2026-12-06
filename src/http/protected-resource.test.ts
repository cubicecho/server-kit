import type { Server } from 'node:http';
import { discoverOAuthProtectedResourceMetadata } from '@modelcontextprotocol/client';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serializeError } from '../log/index.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  bearerChallenge,
  HttpStatus,
  mountProtectedResourceMetadata,
  protectedResourceMetadata,
  protectedResourceMetadataUrl,
  refuseUnauthorized,
} from './index.ts';

const servers: Server[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/**
 * Serves an Express app on a free port, closed after each test.
 *
 * @param app - The app.
 * @returns Where it is, without a trailing slash.
 */
async function listen(app: express.Express): Promise<string> {
  const server = app.listen(0, '127.0.0.1');
  servers.push(server);
  await new Promise<void>((done) => server.once('listening', done));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('not listening');
  }
  return `http://127.0.0.1:${address.port}`;
}

describe('protectedResourceMetadata', () => {
  it('lists the resource, its authorization servers, its scope and the header as the one bearer method', () => {
    expect(
      protectedResourceMetadata({
        resource: 'https://notes.example/mcp',
        authorizationServers: ['https://heautou.example'],
        scopes: ['notes'],
      }),
    ).toEqual({
      resource: 'https://notes.example/mcp',
      authorization_servers: ['https://heautou.example'],
      scopes_supported: ['notes'],
      bearer_methods_supported: ['header'],
    });
  });

  it('leaves out an empty list, as before pairing, and writes the resource without a trailing slash', () => {
    const document = protectedResourceMetadata({
      resource: new URL('https://notes.example/'),
      authorizationServers: [],
    });
    expect(document).toEqual({ resource: 'https://notes.example', bearer_methods_supported: ['header'] });
    expect(Object.keys(document)).not.toContain('authorization_servers');
  });

  it('refuses a resource that is not an absolute URL or has a fragment, and an issuer that is not a URL', () => {
    expect(() => protectedResourceMetadata({ resource: 'notes.example' })).toThrow(TypeError);
    expect(() => protectedResourceMetadata({ resource: 'https://notes.example#x' })).toThrow(/fragment/);
    expect(() =>
      protectedResourceMetadata({ resource: 'https://notes.example', authorizationServers: ['javascript:alert(1)'] }),
    ).toThrow(/authorization server/);
  });
});

describe('protectedResourceMetadataUrl', () => {
  it('puts the well-known path between the host and the resource path', () => {
    expect(protectedResourceMetadataUrl('https://notes.example/mcp')).toBe(
      'https://notes.example/.well-known/oauth-protected-resource/mcp',
    );
    expect(protectedResourceMetadataUrl('https://notes.example/')).toBe(
      'https://notes.example/.well-known/oauth-protected-resource',
    );
  });
});

describe('bearerChallenge', () => {
  it('writes resource_metadata, then scope and error when given', () => {
    const resourceMetadata = 'https://notes.example/.well-known/oauth-protected-resource/mcp';
    expect(bearerChallenge({ resourceMetadata })).toBe(`Bearer resource_metadata="${resourceMetadata}"`);
    expect(bearerChallenge({ resourceMetadata, scopes: ['notes'], error: 'invalid_token' })).toBe(
      `Bearer resource_metadata="${resourceMetadata}", scope="notes", error="invalid_token"`,
    );
  });
});

describe('mountProtectedResourceMetadata', () => {
  it("serves the server's document and each door's, reading the authorization servers at each request", async () => {
    const issuers = vi.fn<() => string[]>().mockReturnValueOnce([]).mockReturnValue(['https://heautou.example']);
    const app = express();
    const port = await listen(app);
    mountProtectedResourceMetadata(app, { serverUrl: port, scopes: ['notes'], authorizationServers: issuers });

    const root = await fetch(`${port}/.well-known/oauth-protected-resource`);
    expect(root.status).toBe(HttpStatus.Ok);
    expect(root.headers.get('access-control-allow-origin')).toBe('*');
    expect(await root.json()).toEqual({
      resource: port,
      scopes_supported: ['notes'],
      bearer_methods_supported: ['header'],
    });

    for (const door of ['mcp', 'graphql']) {
      const answer = await fetch(`${port}/.well-known/oauth-protected-resource/${door}`);
      expect(await answer.json()).toEqual({
        resource: `${port}/${door}`,
        authorization_servers: ['https://heautou.example'],
        scopes_supported: ['notes'],
        bearer_methods_supported: ['header'],
      });
    }
  });

  it('is found by the MCP SDK from the door alone: the path-suffixed document first', async () => {
    const app = express();
    const port = await listen(app);
    mountProtectedResourceMetadata(app, { serverUrl: port, authorizationServers: () => [] });
    const found = await discoverOAuthProtectedResourceMetadata(`${port}/mcp`);
    expect(found.resource).toBe(`${port}/mcp`);
  });

  it('falls back to the root document for a door it has no document of its own for', async () => {
    const app = express();
    const port = await listen(app);
    mountProtectedResourceMetadata(app, { serverUrl: port, paths: [], authorizationServers: () => [] });
    const found = await discoverOAuthProtectedResourceMetadata(`${port}/mcp`);
    expect(found.resource).toBe(port);
  });

  it('answers 503 and logs when the authorization servers cannot be read', async () => {
    const log = recordingLogger();
    const app = express();
    const port = await listen(app);
    const failure = new Error('db down');
    mountProtectedResourceMetadata(app, {
      serverUrl: port,
      authorizationServers: () => Promise.reject(failure),
      log,
    });
    const answer = await fetch(`${port}/.well-known/oauth-protected-resource`);
    expect(answer.status).toBe(HttpStatus.ServiceUnavailable);
    expect(log.lines).toEqual([
      {
        level: 'error',
        message: '[protected-resource] could not read the authorization servers',
        fields: { error: serializeError(failure) },
      },
    ]);
  });
});

describe('refuseUnauthorized', () => {
  it('answers 401 with the challenge and the body it is given, as /graphql would', async () => {
    const app = express();
    const port = await listen(app);
    const resourceMetadata = protectedResourceMetadataUrl(`${port}/graphql`);
    app.post('/graphql', (_req, res) =>
      refuseUnauthorized(
        res,
        { resourceMetadata, scopes: ['notes'] },
        { errors: [{ message: 'Not authenticated', extensions: { code: 'UNAUTHENTICATED' } }] },
      ),
    );
    const answer = await fetch(`${port}/graphql`, { method: 'POST' });
    expect(answer.status).toBe(HttpStatus.Unauthorized);
    expect(answer.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resourceMetadata}", scope="notes"`,
    );
    expect(await answer.json()).toEqual({
      errors: [{ message: 'Not authenticated', extensions: { code: 'UNAUTHENTICATED' } }],
    });
  });
});
