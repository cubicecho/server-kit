import type { Express, Request, Response } from 'express';
import { AUTH_PATHS, type AuthPaths } from '../auth/defaults.ts';
import { HttpStatus } from './status.ts';

/** better-auth's routes, where Express hands them over. */
const AUTH_BASE_PATH = '/api/auth';
/** Where a login button sends the browser, before the provider's id. */
const SIGN_IN_PATH = `${AUTH_BASE_PATH}/oidc-pairing/sign-in`;
/** Where a provider sends the browser back, before its id. */
const CALLBACK_PATH = `${AUTH_BASE_PATH}/sso/callback`;
/** What the login page is told when the hop to better-auth itself failed. */
const SIGN_IN_FAILED = 'sign_in_failed';

/** What the two legs of an OIDC sign-in need. */
export interface AuthRedirectOptions {
  /** The auth instance, whose handler serves both. */
  auth: { handler: (request: globalThis.Request) => Promise<globalThis.Response> };
  /** Where a browser reaches this server. */
  serverUrl: string;
  /** Where users reach the app. */
  appUrl: string;
  /**
   * Pages that are somewhere else in this app.
   *
   * @defaultValue `AUTH_PATHS`
   */
  paths?: Partial<Pick<AuthPaths, 'login'>>;
}

/**
 * Names where a login button sends the browser.
 *
 * @param serverUrl - Where a browser reaches the server.
 * @param providerId - The provider's id.
 * @returns The URL. Absolute, because in development the app is on another origin.
 */
export function oidcSignInUrl(serverUrl: string, providerId: string): string {
  return `${serverUrl}${SIGN_IN_PATH}/${encodeURIComponent(providerId)}`;
}

/**
 * Names the redirect URI a provider has to have registered.
 *
 * @param serverUrl - Where a browser reaches the server.
 * @param providerId - The provider's id.
 * @returns The URL.
 */
export function oidcRedirectUri(serverUrl: string, providerId: string): string {
  return `${serverUrl}${CALLBACK_PATH}/${encodeURIComponent(providerId)}`;
}

/**
 * Mounts the two legs of an OIDC sign-in, the only better-auth routes a browser has to be redirected through.
 *
 * @param app - The Express app. Mount before the static handler, whose fallback would answer both.
 * @param options - The auth instance, and where it and the app are.
 */
export function mountAuthRedirects(app: Express, options: AuthRedirectOptions): void {
  for (const path of [SIGN_IN_PATH, CALLBACK_PATH]) {
    app.get(`${path}/:providerId`, (req, res) => {
      forward(options, req, res).catch((error: unknown) => fail(options, res, error));
    });
  }
}

/**
 * Copies Express's headers into fetch `Headers`, which better-auth reads cookies from.
 *
 * @param raw - The request's headers as Node parsed them.
 * @returns The same headers, repeated ones appended.
 */
function toHeaders(raw: Request['headers']): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const one of [value ?? []].flat()) {
      headers.append(name, one);
    }
  }
  return headers;
}

/**
 * Hands a browser request to better-auth, and carries its redirect back.
 *
 * @param options - The auth instance, and where the server is.
 * @param req - The request.
 * @param res - The response.
 * @throws If better-auth answers without a redirect.
 */
async function forward({ auth, serverUrl }: AuthRedirectOptions, req: Request, res: Response): Promise<void> {
  // Only its path and query: a request line may hold a whole URL, and the origin is ours to say.
  const { pathname, search } = new URL(req.originalUrl, serverUrl);
  const url = Object.assign(new URL(serverUrl), { pathname, search });
  const response = await auth.handler(new globalThis.Request(url, { headers: toHeaders(req.headers) }));
  const location = response.headers.get('location');
  if (location === null) {
    throw new Error(`better-auth answered ${response.status} with no redirect`);
  }
  for (const cookie of response.headers.getSetCookie()) {
    res.append('set-cookie', cookie);
  }
  res.redirect(HttpStatus.Found, location);
}

/**
 * Sends the browser back to the login page, which says that signing in failed.
 *
 * @param options - Where the app is.
 * @param res - The response.
 * @param error - What went wrong, for the log.
 */
function fail({ appUrl, paths }: AuthRedirectOptions, res: Response, error: unknown): void {
  console.error(`[auth] OIDC ${SIGN_IN_FAILED}:`, error);
  if (res.headersSent === false) {
    res.redirect(HttpStatus.Found, `${appUrl}${{ ...AUTH_PATHS, ...paths }.login}?error=${SIGN_IN_FAILED}`);
  }
}
