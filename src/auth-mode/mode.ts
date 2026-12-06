// The auth modes, as plain data: no zod, so `/mcp`, `/http` and `/discovery` can name a mode without the peer.

/**
 * How much a server asks of a caller.
 *
 * - `secure`: today's rules. Every call needs a credential, and plain http to a public URL is warned about.
 * - `trusted`: a credential is still required, but plain http is fine and a keyless `server/discover` is answered
 *   while the server announces itself on the LAN.
 * - `off`: a call without a credential acts as the instance's owner. Only on loopback or a private network.
 */
export const AuthMode = {
  Secure: 'secure',
  Trusted: 'trusted',
  Off: 'off',
} as const;
export type AuthMode = (typeof AuthMode)[keyof typeof AuthMode];

/** Every mode, in order from the strictest. */
export const AUTH_MODES: readonly AuthMode[] = Object.freeze([AuthMode.Secure, AuthMode.Trusted, AuthMode.Off]);

/** The mode a server runs in when its variable is unset or empty. */
export const DEFAULT_AUTH_MODE: AuthMode = AuthMode.Secure;

/**
 * Whether a mode guards the server by the caller's network: `trusted` and `off`, which refuse public client
 * addresses and foreign `Host` headers.
 *
 * @param mode - The server's mode.
 * @returns true for `trusted` and `off`.
 */
export function isNetworkTrusted(mode: AuthMode): boolean {
  return mode !== AuthMode.Secure;
}
