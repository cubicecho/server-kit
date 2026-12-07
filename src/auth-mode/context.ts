import { AuthMode } from './mode.ts';

/** better-auth's `advanced.cookiePrefix` when an app sets none. */
const DEFAULT_COOKIE_PREFIX = 'better-auth';

/** What better-auth puts before a cookie's name over https. */
const SECURE_COOKIE = '__Secure-';

/**
 * Whether a request carries a credential: an `Authorization` header, or this app's better-auth session cookie.
 *
 * Only the app's own cookie counts. Cookies are kept per host, not per port, so a browser sends one app's session to
 * every other app on the same host, and in `off` another app's cookie would take the owner context away.
 *
 * @param headers - The request's headers.
 * @param [cookiePrefix] - The app's better-auth `advanced.cookiePrefix`. better-auth's own default unless given, or
 *   given empty, as better-auth reads an empty one.
 * @returns true when either is present and not empty, whether or not it is valid.
 */
export function hasCredential(headers: Headers, cookiePrefix: string = DEFAULT_COOKIE_PREFIX): boolean {
  const authorization = headers.get('authorization');
  if (authorization !== null && authorization.trim() !== '') {
    return true;
  }
  const prefix = cookiePrefix === '' ? DEFAULT_COOKIE_PREFIX : cookiePrefix;
  // The names better-auth reads a session from, as its getSessionCookie does.
  const sessionNames = [`${prefix}.session_token`, `${prefix}-session_token`];
  return (headers.get('cookie') ?? '').split(';').some((pair) => {
    const separator = pair.indexOf('=');
    const hasValue = separator !== -1 && pair.slice(separator + 1).trim() !== '';
    const trimmed = (separator === -1 ? pair : pair.slice(0, separator)).trim();
    const name = trimmed.startsWith(SECURE_COOKIE) ? trimmed.slice(SECURE_COOKIE.length) : trimmed;
    return hasValue && sessionNames.includes(name);
  });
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
   * The app's better-auth `advanced.cookiePrefix`, so only its own session cookie counts as a credential. Read by the
   * default `isCredentialed` only.
   *
   * @defaultValue `better-auth`, better-auth's own default
   */
  cookiePrefix?: string;
  /**
   * Whether a request carries a credential.
   *
   * @defaultValue {@link hasCredential} with `cookiePrefix`: `Authorization`, or the app's better-auth session cookie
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
  {
    authMode,
    owner,
    cookiePrefix,
    isCredentialed = (headers) => hasCredential(headers, cookiePrefix),
  }: OwnerOptions<TContext>,
): ContextFor<TContext> {
  if (authMode !== AuthMode.Off) {
    return contextFor;
  }
  return (headers, ip) => (isCredentialed(headers) ? contextFor(headers, ip) : owner(ip));
}
