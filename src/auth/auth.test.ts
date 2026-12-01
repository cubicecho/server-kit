import { PGlite } from '@electric-sql/pglite';
import { betterAuth } from 'better-auth';
import { pushSchema } from 'drizzle-kit/api-postgres';
import { boolean, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { id, moment, timestamps } from '../columns/index.ts';
import { authPreset, type MagicLink, sendsMagicLinks, signInPlugins } from './index.ts';

const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  ...timestamps(),
});
const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull(),
  token: text('token').notNull().unique(),
  expiresAt: moment('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  ...timestamps(),
});
const accounts = pgTable('accounts', {
  id: id(),
  userId: uuid('user_id').notNull(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: moment('access_token_expires_at'),
  refreshTokenExpiresAt: moment('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  ...timestamps(),
});
const verifications = pgTable('verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: moment('expires_at').notNull(),
  ...timestamps(),
});
const ssoProviders = pgTable('sso_providers', {
  id: id(),
  issuer: text('issuer').notNull(),
  oidcConfig: text('oidc_config'),
  samlConfig: text('saml_config'),
  userId: uuid('user_id'),
  providerId: text('provider_id').notNull().unique(),
  organizationId: text('organization_id'),
  domain: text('domain').notNull(),
  domainVerified: boolean('domain_verified'),
  name: text('name'),
  source: text('source'),
  registrationAccessToken: text('registration_access_token'),
  registrationClientUri: text('registration_client_uri'),
  createdAt: moment('created_at').defaultNow(),
});
const schema = { users, sessions, accounts, verifications, ssoProviders };

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/;
const APP_URL = 'https://app.example.com';
const db = drizzle({ client: new PGlite('memory://') });

/** An instance as an app builds one, with its links captured. */
function build(deliver: ((link: MagicLink) => Promise<void>) | undefined) {
  return betterAuth({
    ...authPreset({
      db,
      tables: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        ssoProvider: ssoProviders,
      },
      secret: 'test-secret-0123456789abcdef0123456789',
      serverUrl: 'https://api.example.com',
      appUrl: APP_URL,
      paths: { login: '/sign-in' },
    }),
    plugins: [
      ...signInPlugins({
        appUrl: APP_URL,
        deliver,
        oidc: { clientName: 'Test', canPair: () => false },
        paths: { verify: '/check' },
      }),
    ],
  });
}

describe('authPreset and signInPlugins', () => {
  beforeAll(async () => {
    const { sqlStatements } = await pushSchema(schema, db as never);
    for (const statement of sqlStatements) {
      await db.$client.exec(statement);
    }
  });

  it('keeps users and sessions in the database, under UUIDv7 ids, with a token that is not one', async () => {
    const { internalAdapter } = await build(undefined).$context;
    const user = await internalAdapter.createUser(
      { email: 'a@example.com', name: 'a', emailVerified: false },
      { method: 'test' },
    );
    const session = await internalAdapter.createSession(user.id);
    const [row] = await db.select().from(sessions);
    expect(user.id).toMatch(UUID_V7);
    expect(row).toMatchObject({ id: session.id, token: session.token, userId: user.id });
    expect(row?.id).toMatch(UUID_V7);
    expect(session.token).not.toMatch(/-/);
  });

  it('emails a link to the app, and stores its token hashed', async () => {
    const links: MagicLink[] = [];
    const auth = build(async (link) => void links.push(link));
    await auth.api.signInMagicLink({ body: { email: 'b@example.com' }, headers: new Headers() });
    const [link] = links;
    expect(link?.url).toBe(`${APP_URL}/check?token=${link?.token}`);
    const stored = await db.select().from(verifications);
    expect(JSON.stringify(stored)).not.toContain(link?.token);
  });

  it('knows whether an instance can email, and offers no password either way', () => {
    expect(sendsMagicLinks(build(async () => {}))).toBe(true);
    expect(sendsMagicLinks(build(undefined))).toBe(false);
    expect(build(undefined).options).not.toHaveProperty('emailAndPassword');
  });

  it('sends a failed sign-in to the app, and trusts only its origin', () => {
    const { options } = build(undefined);
    expect(options.onAPIError.errorURL).toBe(`${APP_URL}/sign-in`);
    expect(options.trustedOrigins).toEqual([APP_URL]);
  });

  it('leaves OIDC out only when it is told to, and then keeps the rest exact', async () => {
    const options = { appUrl: APP_URL, deliver: async () => {} };
    const without = betterAuth({
      ...authPreset({
        db,
        tables: { user: users, session: sessions, account: accounts, verification: verifications },
        secret: 'test-secret-0123456789abcdef0123456789',
        serverUrl: 'https://api.example.com',
        appUrl: APP_URL,
      }),
      plugins: [...signInPlugins({ ...options, oidc: false })],
    });
    expect(without.api.signInMagicLink).toBeTypeOf('function');
    // @ts-expect-error there is no pairing without OIDC
    expect(without.api.pairOidcProvider).toBeUndefined();
    expect(build(undefined).api.pairOidcProvider).toBeTypeOf('function');
    // @ts-expect-error an email is required
    await expect(without.api.signInMagicLink({ body: {}, headers: new Headers() })).rejects.toThrow();
    // @ts-expect-error OIDC is either set up or refused, never forgotten
    signInPlugins.bind(null, options);
  });
});
