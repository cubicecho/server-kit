import { request } from 'node:http';
import type { NetworkInterfaceInfo } from 'node:os';
import express from 'express';
import { createSchema, createYoga, type YogaInitialContext } from 'graphql-yoga';
import { describe, expect, it } from 'vitest';
import { DatabaseBootError } from '../db/errors.ts';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  AuthMode,
  AuthModeError,
  authModeGuards,
  checkAuthMode,
  hasCredential,
  isPrivateAddress,
  isPrivateListen,
  ownerWhenKeyless,
  parseAuthMode,
  warnStrayAuthVariables,
} from './index.ts';

const VARIABLE = 'NOTES_AUTH_MODE';

/**
 * Builds a machine's interfaces from their addresses.
 *
 * @param addresses - One address per interface.
 * @returns What `os.networkInterfaces()` would give.
 */
function interfacesOf(...addresses: string[]): NodeJS.Dict<NetworkInterfaceInfo[]> {
  return Object.fromEntries(
    addresses.map((address, index) => [
      `if${index}`,
      [{ address, netmask: '', family: address.includes(':') ? 'IPv6' : 'IPv4', mac: '', internal: false, cidr: null }],
    ]),
  ) as NodeJS.Dict<NetworkInterfaceInfo[]>;
}

describe('parseAuthMode', () => {
  it('reads unset and empty as secure', () => {
    expect(parseAuthMode(undefined, { variable: VARIABLE })).toBe(AuthMode.Secure);
    expect(parseAuthMode('', { variable: VARIABLE })).toBe(AuthMode.Secure);
    expect(parseAuthMode('  ', { variable: VARIABLE })).toBe(AuthMode.Secure);
  });

  it('reads each mode', () => {
    expect(parseAuthMode('trusted', { variable: VARIABLE })).toBe(AuthMode.Trusted);
    expect(parseAuthMode('off', { variable: VARIABLE })).toBe(AuthMode.Off);
  });

  it('refuses an unknown value, naming the variable and the modes, and never falls back', () => {
    const parse = () => parseAuthMode('open', { variable: VARIABLE });
    expect(parse).toThrow(AuthModeError);
    expect(parse).toThrow(/NOTES_AUTH_MODE is "open".*secure, trusted, off/);
  });

  it('is a DatabaseBootError, which boot prints as a sentence', () => {
    expect(() => parseAuthMode('OFF', { variable: VARIABLE })).toThrow(DatabaseBootError);
  });

  it('refuses a mode the server does not offer', () => {
    const parse = () => parseAuthMode('off', { variable: VARIABLE, offered: [AuthMode.Secure] });
    expect(parse).toThrow(/does not offer.*one of: secure\./);
    expect(parseAuthMode(undefined, { variable: VARIABLE, offered: [AuthMode.Secure] })).toBe(AuthMode.Secure);
  });
});

describe('warnStrayAuthVariables', () => {
  it('warns about an unprefixed AUTH_MODE and SECURE_LOCAL_NET, and nothing else', () => {
    const log = recordingLogger();
    warnStrayAuthVariables({ AUTH_MODE: 'off', SECURE_LOCAL_NET: 'true', NOTES_AUTH_MODE: 'trusted' }, VARIABLE, log);
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: '[auth] AUTH_MODE is set but does nothing. This server reads its auth mode from NOTES_AUTH_MODE.',
        fields: { variable: 'AUTH_MODE' },
      },
      {
        level: 'warn',
        message:
          '[auth] SECURE_LOCAL_NET is set but does nothing. This server reads its auth mode from NOTES_AUTH_MODE.',
        fields: { variable: 'SECURE_LOCAL_NET' },
      },
    ]);
    const quiet = recordingLogger();
    warnStrayAuthVariables({ NOTES_AUTH_MODE: 'off' }, VARIABLE, quiet);
    expect(quiet.lines).toEqual([]);
  });
});

describe('isPrivateAddress', () => {
  it('takes loopback and the private ranges in both families, mapped IPv4 included', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.10', '::1', 'fd00::1']) {
      expect(isPrivateAddress(address)).toBe(true);
    }
    expect(isPrivateAddress('::ffff:192.168.1.10')).toBe(true);
    expect(isPrivateAddress('[::1]')).toBe(true);
  });

  it('refuses public addresses and names', () => {
    for (const address of ['8.8.8.8', '172.32.0.1', '203.0.113.9', '2001:db8::1', '::ffff:8.8.8.8', 'nas', '']) {
      expect(isPrivateAddress(address)).toBe(false);
    }
  });
});

describe('isPrivateListen', () => {
  it('takes loopback and a private address, and a wildcard only on a machine with no public address', () => {
    expect(isPrivateListen('127.0.0.1', interfacesOf('8.8.8.8'))).toBe(true);
    expect(isPrivateListen('localhost', interfacesOf('8.8.8.8'))).toBe(true);
    expect(isPrivateListen('192.168.1.2', interfacesOf('8.8.8.8'))).toBe(true);
    expect(isPrivateListen('0.0.0.0', interfacesOf('127.0.0.1', '172.18.0.4', 'fe80::1'))).toBe(true);
    expect(isPrivateListen(undefined, interfacesOf('127.0.0.1', '203.0.113.9'))).toBe(false);
    expect(isPrivateListen('203.0.113.9', interfacesOf('203.0.113.9'))).toBe(false);
  });
});

describe('checkAuthMode', () => {
  const PUBLIC = interfacesOf('127.0.0.1', '203.0.113.9');

  it('refuses off on a public bind', () => {
    const boot = () =>
      checkAuthMode({
        mode: AuthMode.Off,
        variable: VARIABLE,
        serverUrl: 'http://nas:4000',
        log: recordingLogger(),
        interfaces: PUBLIC,
      });
    expect(boot).toThrow(AuthModeError);
    expect(boot).toThrow(/NOTES_AUTH_MODE is off.*every interface.*Listen on loopback or a private address/);
  });

  it('refuses off with a public server URL, as behind a reverse proxy on a private bridge', () => {
    const boot = () =>
      checkAuthMode({
        mode: AuthMode.Off,
        variable: VARIABLE,
        serverUrl: 'https://notes.example.com',
        log: recordingLogger(),
        interfaces: interfacesOf('127.0.0.1', '172.18.0.4'),
      });
    expect(boot).toThrow(AuthModeError);
    expect(boot).toThrow(/NOTES_AUTH_MODE is off, but https:\/\/notes\.example\.com is a public URL/);
  });

  it('names every private range it accepts when it refuses a bind', () => {
    const boot = () =>
      checkAuthMode({
        mode: AuthMode.Off,
        variable: VARIABLE,
        serverUrl: 'http://nas:4000',
        log: recordingLogger(),
        interfaces: PUBLIC,
      });
    expect(boot).toThrow(/169\.254\/16.*fe80::\/10/);
  });

  it('starts off with a private server URL on a private bridge', () => {
    for (const serverUrl of [
      'http://nas:4000',
      'http://nas.lan',
      'http://192.168.1.10:4000',
      'http://[fd00::1]:4000',
    ]) {
      checkAuthMode({
        mode: AuthMode.Off,
        variable: VARIABLE,
        serverUrl,
        log: recordingLogger(),
        interfaces: interfacesOf('127.0.0.1', '172.18.0.4'),
      });
    }
  });

  it('starts off on loopback, with a warning', () => {
    const log = recordingLogger();
    checkAuthMode({
      mode: AuthMode.Off,
      variable: VARIABLE,
      listenHost: '127.0.0.1',
      serverUrl: 'http://localhost:4000',
      log,
      interfaces: PUBLIC,
    });
    expect(log.lines).toEqual([
      { level: 'warn', message: expect.stringMatching(/^\[auth\] Auth mode is off\./), fields: { authMode: 'off' } },
    ]);
  });

  it('warns about plain http to a public URL in secure, and not in trusted or on loopback', () => {
    const log = recordingLogger();
    checkAuthMode({ mode: AuthMode.Secure, variable: VARIABLE, serverUrl: 'http://notes.example', log });
    expect(log.lines).toEqual([
      { level: 'info', message: '[auth] Auth mode: secure.', fields: { authMode: 'secure' } },
      {
        level: 'warn',
        message: expect.stringContaining('http://notes.example is plain http'),
        fields: { authMode: 'secure' },
      },
    ]);
    const quiet = recordingLogger();
    checkAuthMode({ mode: AuthMode.Secure, variable: VARIABLE, serverUrl: 'http://localhost:4000', log: quiet });
    checkAuthMode({ mode: AuthMode.Secure, variable: VARIABLE, serverUrl: 'https://notes.example', log: quiet });
    checkAuthMode({ mode: AuthMode.Trusted, variable: VARIABLE, serverUrl: 'http://nas.lan', log: quiet });
    expect(quiet.lines.map((line) => line.message).join('\n')).not.toContain('plain http,');
    expect(quiet.lines.at(-1)).toEqual({
      level: 'warn',
      message: expect.stringMatching(/^\[auth\] Auth mode is trusted\./),
      fields: { authMode: 'trusted' },
    });
  });

  it('reads the scheme as a URL does, whatever its case', () => {
    const log = recordingLogger();
    checkAuthMode({ mode: AuthMode.Secure, variable: VARIABLE, serverUrl: 'HTTP://notes.example', log });
    expect(log.lines.map((line) => line.level)).toEqual(['info', 'warn']);
  });
});

describe('hasCredential', () => {
  it('sees Authorization and a better-auth session cookie, and nothing else', () => {
    expect(hasCredential(new Headers({ authorization: 'Bearer notes_x' }))).toBe(true);
    expect(hasCredential(new Headers({ cookie: 'theme=dark; __Secure-better-auth.session_token=abc' }))).toBe(true);
    expect(hasCredential(new Headers({ cookie: 'better-auth-session_token=abc' }))).toBe(true);
    expect(hasCredential(new Headers({ cookie: 'theme=dark' }))).toBe(false);
    expect(hasCredential(new Headers({ authorization: '' }))).toBe(false);
    expect(hasCredential(new Headers())).toBe(false);
  });

  it("reads only the app's own session cookie, since apps on one host share cookies across ports", () => {
    const otherApp = new Headers({ cookie: 'theme=dark; notes.session_token=abc' });
    expect(hasCredential(otherApp)).toBe(false);
    expect(hasCredential(otherApp, 'tasks')).toBe(false);
    expect(hasCredential(otherApp, 'notes')).toBe(true);
    expect(hasCredential(new Headers({ cookie: '__Secure-notes.session_token=abc' }), 'notes')).toBe(true);
    expect(hasCredential(new Headers({ cookie: 'mynotes.session_token=abc' }), 'notes')).toBe(false);
  });

  it('counts a session cookie only with a value, and reads an empty prefix as the default', () => {
    expect(hasCredential(new Headers({ cookie: 'better-auth.session_token=' }))).toBe(false);
    expect(hasCredential(new Headers({ cookie: 'better-auth.session_token= ; theme=dark' }))).toBe(false);
    expect(hasCredential(new Headers({ cookie: 'better-auth.session_token' }))).toBe(false);
    expect(hasCredential(new Headers({ cookie: 'better-auth.session_token=abc' }), '')).toBe(true);
  });
});

/** What the test context holds: who the caller is, or null for nobody. */
interface Context {
  user: string | null;
}

/** The test app's factory: a known key is `alice`, an unknown one nobody, as better-auth would read them. */
const contextFor = async (headers: Headers): Promise<Context> => ({
  user: headers.get('authorization') === 'Bearer notes_good' ? 'alice' : null,
});

describe('ownerWhenKeyless', () => {
  const owner = async () => ({ user: 'owner' });

  it('leaves the factory alone outside off', () => {
    expect(ownerWhenKeyless(contextFor, { authMode: AuthMode.Trusted, owner })).toBe(contextFor);
  });

  it("acts as the owner under another app's session cookie, and reads its own under cookiePrefix", async () => {
    const otherApp = new Headers({ cookie: 'tasks.session_token=abc' });
    const own = new Headers({ cookie: 'notes.session_token=abc' });
    const keyless = ownerWhenKeyless(contextFor, { authMode: AuthMode.Off, owner, cookiePrefix: 'notes' });
    expect(await keyless(otherApp)).toEqual({ user: 'owner' });
    expect(await keyless(own)).toEqual({ user: null });
  });

  describe('on /graphql, through Yoga', () => {
    const yoga = createYoga({
      schema: createSchema<Context & YogaInitialContext>({
        typeDefs: 'type Query { me: String! }',
        resolvers: {
          Query: {
            me: (_parent, _args, { user }) => {
              if (user === null) {
                throw new Error('Sign in first.');
              }
              return user;
            },
          },
        },
      }),
      context: ({ request }) => ownerWhenKeyless(contextFor, { authMode: AuthMode.Off, owner })(request.headers),
    });

    /**
     * Asks who the caller is.
     *
     * @param headers - The request's headers.
     * @returns The answer.
     */
    async function me(headers: Record<string, string> = {}) {
      const response = await yoga.fetch('http://localhost/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ query: '{ me }' }),
      });
      return (await response.json()) as { data?: { me: string } | null; errors?: unknown[] };
    }

    it('acts as the owner with no credential', async () => {
      expect((await me()).data?.me).toBe('owner');
    });

    it('still reads a credential that is sent, and refuses a bad one', async () => {
      expect((await me({ authorization: 'Bearer notes_good' })).data?.me).toBe('alice');
      expect((await me({ authorization: 'Bearer notes_bad' })).errors).toHaveLength(1);
    });
  });
});

describe('authModeGuards', () => {
  /**
   * Serves a guarded app and asks it once.
   *
   * @param mode - The auth mode.
   * @param headers - The request's headers.
   * @param [trustProxy] - Whether `X-Forwarded-For` names the client.
   * @returns The status.
   */
  async function status(mode: AuthMode, headers: Record<string, string>, trustProxy = true): Promise<number> {
    const app = express();
    app.set('trust proxy', trustProxy ? 1 : false);
    app.use(authModeGuards({ mode, allowedHosts: () => ['nas.lan'], allowedOrigins: () => ['http://nas.lan'] }));
    app.get('/', (_req, res) => {
      res.send('ok');
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((done) => server.once('listening', done));
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    try {
      return await new Promise<number>((settle, fail) => {
        const outgoing = request({ host: '127.0.0.1', port, path: '/', headers }, (response) => {
          response.resume();
          settle(response.statusCode ?? 0);
        });
        outgoing.on('error', fail);
        outgoing.end();
      });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }

  it('adds nothing in secure', async () => {
    expect(await status(AuthMode.Secure, { 'x-forwarded-for': '203.0.113.9', host: 'evil.example' })).toBe(200);
  });

  it.each([AuthMode.Trusted, AuthMode.Off])('refuses a public client address in %s', async (mode) => {
    expect(await status(mode, { 'x-forwarded-for': '203.0.113.9' })).toBe(403);
    expect(await status(mode, { 'x-forwarded-for': '192.168.1.20' })).toBe(200);
    expect(await status(mode, {}, false)).toBe(200);
  });

  it.each([AuthMode.Trusted, AuthMode.Off])('refuses a foreign Host header and Origin in %s', async (mode) => {
    expect(await status(mode, { host: 'evil.example' })).toBe(403);
    expect(await status(mode, { host: 'nas.lan:4000' })).toBe(200);
    expect(await status(mode, { origin: 'https://evil.example' })).toBe(403);
  });
});
