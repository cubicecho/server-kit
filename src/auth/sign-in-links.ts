import { createHash, randomBytes } from 'node:crypto';
import { MS_PER_MINUTE } from '../consts.ts';
import { withDefaults } from '../settings.ts';
import { AUTH_DEFAULTS, AUTH_PATHS, type AuthPaths, type AuthSettings } from './defaults.ts';
import type { AuthInstance, SignedIn } from './setup.ts';

/** Bytes of randomness in a link's token. */
const TOKEN_BYTES = 32;
const IDENTIFIER_PREFIX = 'server-kit:sign-in-link:';

/** A link that signs one person in, once. */
export interface SignInLink {
  /** The secret. Show it once, and never log it. */
  token: string;
  expiresAt: Date;
}

/**
 * Where a link is kept: under its token's hash, so that a copy of the database holds no link that works.
 *
 * @param token - The link's token.
 * @returns The identifier.
 */
function identifierOf(token: string): string {
  return IDENTIFIER_PREFIX + createHash('sha256').update(token).digest('hex');
}

/**
 * Makes a link that signs its holder in as a user, once. For another device of their own, made from a session and
 * never from an API key, and for a recovery command run beside the server.
 *
 * @param auth - The auth instance.
 * @param userId - An existing user. The caller has checked that they may sign in as them.
 * @param [overrides] - How long it works.
 * @returns The link.
 */
export async function createSignInLink(
  auth: AuthInstance,
  userId: string,
  overrides: Partial<Pick<AuthSettings, 'signInLinkTtlMinutes'>> = {},
): Promise<SignInLink> {
  const { signInLinkTtlMinutes } = withDefaults(AUTH_DEFAULTS, overrides);
  const { internalAdapter } = await auth.$context;
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const expiresAt = new Date(Date.now() + signInLinkTtlMinutes * MS_PER_MINUTE);
  await internalAdapter.createVerificationValue({ identifier: identifierOf(token), value: userId, expiresAt });
  return { token, expiresAt };
}

/**
 * Signs in with a link, and uses it up. Throttle the caller first.
 *
 * @param auth - The auth instance.
 * @param token - The link's token.
 * @returns The session, or null for a link that is unknown, used or expired, or whose user is gone.
 */
export async function spendSignInLink(auth: AuthInstance, token: string): Promise<SignedIn | null> {
  const { internalAdapter } = await auth.$context;
  const link = await internalAdapter.consumeVerificationValue(identifierOf(token));
  const user = link === null ? null : await internalAdapter.findUserById(link.value);
  if (user === null) {
    return null;
  }
  const session = await internalAdapter.createSession(user.id);
  return { token: session.token, userId: user.id };
}

/**
 * The address a link is opened at.
 *
 * @param appUrl - Where users reach the app.
 * @param token - The link's token.
 * @param [paths] - Pages that are somewhere else in this app.
 * @returns The URL. The token is in its fragment, which no server or proxy on the way is sent.
 */
export function signInLinkUrl(appUrl: string, token: string, paths: Partial<AuthPaths> = {}): string {
  return `${appUrl}${withDefaults(AUTH_PATHS, paths ?? {}).link}#token=${encodeURIComponent(token)}`;
}
