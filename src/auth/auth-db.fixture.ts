import { PGlite } from '@electric-sql/pglite';
import { pushSchema } from 'drizzle-kit/api-postgres';
import { boolean, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { id, moment, timestamps } from '../columns/index.ts';

// The tables better-auth keeps, as an app declares them.

export const users = pgTable('users', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  ...timestamps(),
});
export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull(),
  token: text('token').notNull().unique(),
  expiresAt: moment('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  ...timestamps(),
});
export const accounts = pgTable('accounts', {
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
export const verifications = pgTable('verifications', {
  id: id(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: moment('expires_at').notNull(),
  ...timestamps(),
});
export const ssoProviders = pgTable('sso_providers', {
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
/** The api-key plugin's table. */
export const apikeys = pgTable('apikeys', {
  id: id(),
  configId: text('config_id').notNull().default('default'),
  name: text('name'),
  start: text('start'),
  referenceId: uuid('reference_id').notNull(),
  prefix: text('prefix'),
  key: text('key').notNull(),
  refillInterval: integer('refill_interval'),
  refillAmount: integer('refill_amount'),
  lastRefillAt: moment('last_refill_at'),
  enabled: boolean('enabled').default(true),
  rateLimitEnabled: boolean('rate_limit_enabled').default(true),
  rateLimitTimeWindow: integer('rate_limit_time_window'),
  rateLimitMax: integer('rate_limit_max'),
  requestCount: integer('request_count').default(0),
  remaining: integer('remaining'),
  lastRequest: moment('last_request'),
  expiresAt: moment('expires_at'),
  permissions: text('permissions'),
  metadata: text('metadata'),
  ...timestamps(),
});
const schema = { users, sessions, accounts, verifications, ssoProviders, apikeys };

/** What `authPreset` takes as `tables`. */
export const AUTH_TABLES = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  ssoProvider: ssoProviders,
};

/**
 * Builds an in-memory Postgres with better-auth's tables in it.
 *
 * @returns The Drizzle client.
 */
export async function createAuthDb() {
  const db = drizzle({ client: new PGlite('memory://') });
  const { sqlStatements } = await pushSchema(schema, db as never);
  for (const statement of sqlStatements) {
    await db.$client.exec(statement);
  }
  return db;
}
