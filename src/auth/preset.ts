import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { SECONDS_PER_DAY } from '../consts.ts';
import { withDefaults } from '../settings.ts';
import { AUTH_DEFAULTS, AUTH_PATHS, type AuthPaths, type AuthSettings } from './defaults.ts';

/** The tables better-auth keeps, by its own model names. */
export interface AuthTables {
  user: unknown;
  session: unknown;
  account: unknown;
  verification: unknown;
  /** Tables plugins add, such as `apikey` and `ssoProvider`. */
  [model: string]: unknown;
}

/** What an app gives the preset. */
export interface AuthPresetOptions extends Partial<Pick<AuthSettings, 'sessionTtlDays'>> {
  /** The Drizzle client. */
  db: Parameters<typeof drizzleAdapter>[0];
  /** The tables, passed explicitly: the rc Drizzle client is keyed by relations, so they cannot be discovered. */
  tables: AuthTables;
  /** What better-auth signs with. */
  secret: string;
  /** Where a browser reaches this server. */
  serverUrl: string;
  /** Where users reach the app. A sign-in may finish there. */
  appUrl: string;
  /**
   * Pages that are somewhere else in this app.
   *
   * @defaultValue `AUTH_PATHS`
   */
  paths?: Partial<AuthPaths>;
}

/**
 * The better-auth options every server shares. Spread it into `betterAuth`, then add plugins and hooks.
 *
 * @param options - What differs per app.
 * @returns Sessions in Postgres, ids from the columns' own defaults, and the app's origin trusted.
 */
export function authPreset({
  db,
  tables,
  secret,
  serverUrl,
  appUrl,
  paths,
  sessionTtlDays = AUTH_DEFAULTS.sessionTtlDays,
}: AuthPresetOptions) {
  return {
    database: drizzleAdapter(db, { provider: 'pg', schema: tables }),
    secret,
    baseURL: serverUrl,
    trustedOrigins: [new URL(appUrl).origin],
    // On Postgres this leaves the id out of the insert, so the column's uuidv7() fills it.
    advanced: { database: { generateId: 'uuid' as const } },
    // An address nothing has verified may be changed, so a typo at setup is not the account's for good.
    user: { changeEmail: { enabled: true, updateEmailWithoutVerification: true } },
    session: { expiresIn: sessionTtlDays * SECONDS_PER_DAY },
    onAPIError: { errorURL: `${appUrl}${withDefaults(AUTH_PATHS, paths ?? {}).login}` },
  };
}
