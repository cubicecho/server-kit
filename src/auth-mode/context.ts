import { AuthMode } from './mode.ts';

/** A better-auth session cookie, under any cookie prefix and with or without `__Secure-`: `notes.session_token=…`. */
const SESSION_COOKIE = /(?:^|;)\s*[^=;]*session_token=/;

/**
 * Whether a request carries a credential: an `Authorization` header, or a better-auth session cookie.
 *
 * @param headers - The request's headers.
 * @returns true when either is present and not empty, whether or not it is valid.
 */
export function hasCredential(headers: Headers): boolean {
  const authorization = headers.get('authorization');
  const cookie = headers.get('cookie');
  return (authorization !== null && authorization.trim() !== '') || (cookie !== null && SESSION_COOKIE.test(cookie));
}

/** The context factory `/graphql` uses: the request's headers, and the client's address where there is one. */
export type ContextFor<TContext> = (headers: Headers, ip?: string) => Promise<TContext>;

/** What the `off` mode needs from the app. */
export interface OwnerOptions<TContext> {
  /** The server's mode. Every mode but `off` leaves the factory as it is. */
  authMode: AuthMode;
  /**
   * The context a call without a credential gets in `off`: the instance owner's principal, as the app builds it for a
   * signed-in owner, so graphql-casl lets it through.
   *
   * @param ip - The client's address, where there is one.
   */
  owner: (ip?: string) => Promise<TContext>;
  /**
   * Whether a request carries a credential.
   *
   * @defaultValue {@link hasCredential}: `Authorization`, or a better-auth session cookie
   */
  isCredentialed?: (headers: Headers) => boolean;
}

/**
 * Wraps a context factory so that, in `off`, a call with no credential acts as the owner. A credential that is sent
 * is still read by the app's factory, so a bad one is refused as in every mode.
 *
 * @typeParam TContext - The app's GraphQL context.
 * @param contextFor - The app's factory.
 * @param options - The mode, the owner and how a credential is told.
 * @returns The factory to give Yoga's `context` and `/mcp`'s `contextFromRequest`. The app's own outside `off`.
 */
export function ownerWhenKeyless<TContext>(
  contextFor: ContextFor<TContext>,
  { authMode, owner, isCredentialed = hasCredential }: OwnerOptions<TContext>,
): ContextFor<TContext> {
  if (authMode !== AuthMode.Off) {
    return contextFor;
  }
  return (headers, ip) => (isCredentialed(headers) ? contextFor(headers, ip) : owner(ip));
}
