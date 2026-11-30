import { oidcPairingPlugins } from '@cubicecho/better-auth-oidc-pairing';
import { bearer, magicLink } from 'better-auth/plugins';
import { AUTH_DEFAULTS, AUTH_PATHS, type AuthPaths, type AuthSettings } from './defaults.ts';

const SECONDS_PER_MINUTE = 60;
/** better-auth's id for the magic-link plugin. */
const MAGIC_LINK_PLUGIN_ID = 'magic-link';

/** What delivering one sign-in link is given. */
export interface MagicLink {
  email: string;
  /** The link to the app, with the token in its query. */
  url: string;
  token: string;
}

/** What an app gives `signInPlugins`. */
export interface SignInOptions extends Partial<Pick<AuthSettings, 'magicLinkTtlMinutes'>> {
  /** Where users reach the app. */
  appUrl: string;
  /** Delivers a sign-in link, or undefined on an instance that cannot email. */
  deliver: ((link: MagicLink) => Promise<void>) | undefined;
  /** OIDC sign-in and pairing, without the two URLs, which follow from `appUrl`. */
  oidc: Omit<Parameters<typeof oidcPairingPlugins>[0], 'signedInURL' | 'errorURL'>;
  /**
   * Pages that are somewhere else in this app.
   *
   * @defaultValue `AUTH_PATHS`
   */
  paths?: Partial<AuthPaths>;
}

/**
 * How people sign in: bearer sessions, OIDC with pairing, and emailed links. Never a password.
 *
 * @param options - The app's links and provider.
 * @returns The plugins, to spread into `plugins`.
 */
export function signInPlugins({
  appUrl,
  deliver,
  oidc,
  paths,
  magicLinkTtlMinutes = AUTH_DEFAULTS.magicLinkTtlMinutes,
}: SignInOptions) {
  const { login, verify, signedIn } = { ...AUTH_PATHS, ...paths };
  const links =
    deliver === undefined
      ? []
      : [
          magicLink({
            expiresIn: magicLinkTtlMinutes * SECONDS_PER_MINUTE,
            storeToken: 'hashed',
            // Links go to the app, which spends the token over GraphQL. The REST verify route is not mounted.
            sendMagicLink: ({ email, token }) =>
              deliver({ email, token, url: `${appUrl}${verify}?token=${encodeURIComponent(token)}` }),
          }),
        ];
  return [
    bearer(),
    ...oidcPairingPlugins({ ...oidc, signedInURL: `${appUrl}${signedIn}`, errorURL: `${appUrl}${login}` }),
    ...links,
  ];
}

/**
 * Whether an instance emails sign-in links.
 *
 * @param auth - The auth instance.
 * @returns true when it was built with a way to deliver them.
 */
export function sendsMagicLinks(auth: { options: { plugins?: readonly { id: string }[] } }): boolean {
  return (auth.options.plugins ?? []).some((plugin) => plugin.id === MAGIC_LINK_PLUGIN_ID);
}
