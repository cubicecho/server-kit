import { apiKey } from '@better-auth/api-key';
import { betterAuth } from 'better-auth';
import { describe, expect, it } from 'vitest';
import { AUTH_TABLES, apikeys, createAuthDb } from './auth-db.fixture.ts';
import { apiKeyOptions, authPreset, bearerApiKey, bearerRefusal, signInPlugins } from './index.ts';

const APP_URL = 'https://app.example.com';
const PREFIX = 'kit_';
const db = await createAuthDb();

/**
 * An instance as an app builds one, with API keys that are sessions too.
 *
 * @param keys - The api-key plugin's options, as the app gives them.
 * @returns The better-auth instance.
 */
function build(keys: { defaultPrefix?: string }) {
  return betterAuth({
    ...authPreset({
      db,
      tables: { ...AUTH_TABLES, apikey: apikeys },
      secret: 'test-secret-0123456789abcdef0123456789',
      serverUrl: 'https://api.example.com',
      appUrl: APP_URL,
    }),
    plugins: [
      apiKey({ ...keys, enableSessionForAPIKeys: true, rateLimit: { enabled: false } }),
      ...signInPlugins({ appUrl: APP_URL, deliver: undefined, oidc: false }),
    ],
  });
}

const auth = build(apiKeyOptions({ prefix: PREFIX }));
const { internalAdapter } = await auth.$context;
const user = await internalAdapter.createUser(
  { email: 'k@example.com', name: 'k', emailVerified: false },
  { method: 'test' },
);
const { key } = await auth.api.createApiKey({ body: { userId: user.id } });
// A key from before the prefix, and one from a server with a prefix of its own, in the same table.
const { key: unprefixed } = await build({}).api.createApiKey({ body: { userId: user.id } });
const { key: foreign } = await build(apiKeyOptions({ prefix: 'other_' })).api.createApiKey({
  body: { userId: user.id },
});

/**
 * Who a request's headers sign in as.
 *
 * @param headers - The request's headers.
 * @returns The user's id, or null for nobody.
 */
async function signedIn(headers: Record<string, string>): Promise<string | null> {
  const session = await auth.api.getSession({ headers: new Headers(headers) });
  return session?.user.id ?? null;
}

describe('API keys over Authorization: Bearer', () => {
  it('mints keys with the prefix', () => {
    expect(key.startsWith(PREFIX)).toBe(true);
    expect(unprefixed.startsWith(PREFIX)).toBe(false);
  });

  it('accepts a prefixed Bearer key', async () => {
    const headers = new Headers({ authorization: `Bearer ${key}` });
    expect(bearerApiKey(headers, PREFIX)).toBe(key);
    expect(await signedIn({ authorization: `Bearer ${key}` })).toBe(user.id);
    const read = bearerApiKey(headers, PREFIX);
    expect(read).not.toBeNull();
    expect((await auth.api.verifyApiKey({ body: { key: read ?? '' } })).key?.referenceId).toBe(user.id);
    expect(bearerRefusal(headers, PREFIX)).toBeUndefined();
  });

  it('still signs in with a session token over Bearer', async () => {
    const { token } = await internalAdapter.createSession(user.id);
    expect(bearerApiKey(new Headers({ authorization: `Bearer ${token}` }), PREFIX)).toBeNull();
    expect(await signedIn({ authorization: `Bearer ${token}` })).toBe(user.id);
  });

  it.each([
    ['a key minted before the prefix', () => unprefixed],
    ["another server's key", () => foreign],
  ])('refuses %s, and says to mint a new one', async (_name, sent) => {
    const headers = { authorization: `Bearer ${sent()}` };
    expect(bearerApiKey(new Headers(headers), PREFIX)).toBeNull();
    expect(await signedIn(headers)).toBeNull();
    expect(bearerRefusal(new Headers(headers), PREFIX)).toMatch(/mint a new key.*Authorization: Bearer kit_/);
  });

  it('ignores x-api-key', async () => {
    const headers = { 'x-api-key': key };
    expect(bearerApiKey(new Headers(headers), PREFIX)).toBeNull();
    expect(await signedIn(headers)).toBeNull();
    expect(bearerRefusal(new Headers(headers), PREFIX)).toBeUndefined();
  });

  it('takes only a lowercase name and an underscore as a prefix', () => {
    for (const prefix of ['notes', 'Notes_', '1notes_', 'no-tes_', '']) {
      expect(() => apiKeyOptions({ prefix })).toThrow(TypeError);
    }
    expect(apiKeyOptions({ prefix: 'notes2_' }).defaultPrefix).toBe('notes2_');
  });
});
