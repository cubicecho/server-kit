import { oidcPairingPlugins } from '@cubicecho/better-auth-oidc-pairing';
import { bearer, magicLink } from 'better-auth/plugins';
import { SECONDS_PER_MINUTE } from '../consts.ts';
import { withDefaults } from '../settings.ts';
import { AUTH_DEFAULTS, AUTH_PATHS, type AuthPaths, type AuthSettings, type SetupSettings } from './defaults.ts';
import { refuseLinkBeforeSetup, type SetupGate, setupPlugin } from './setup.ts';

/** better-auth's id for the magic-link plugin. */
const MAGIC_LINK_PLUGIN_ID = 'magic-link';

/** What delivering one sign-in link is given. */
export interface MagicLink {
  email: string;
  /** The link to the app, with the token in its query. */
  url: string;
  token: string;
}

/** OIDC sign-in and pairing, without the two URLs, which follow from `appUrl`. */
export type OidcOptions = Omit<Parameters<typeof oidcPairingPlugins>[0], 'signedInURL' | 'errorURL'>;

/** What an app gives `signInPlugins`, besides OIDC. */
export interface SignInOptions
  extends Partial<Pick<AuthSettings, 'magicLinkTtlMinutes'>>,
    Partial<Pick<SetupSettings, 'claimSeconds'>> {
  /** Where users reach the app. */
  appUrl: string;
  /** Delivers a sign-in link, or undefined on an instance that cannot email. */
  deliver: ((link: MagicLink) => Promise<void>) | undefined;
  /**
   * Pages that are somewhere else in this app.
   *
   * @defaultValue `AUTH_PATHS`
   */
  paths?: Partial<AuthPaths>;
  /** How an instance with no account is set up. Without it, the first account is made by whoever signs in first. */
  setup?: SetupGate;
}

/**
 * The plugins every server has: bearer sessions, and emailed links when there is a way to deliver them.
 *
 * @param options - The app's links.
 * @returns The plugins.
 */
function linkPlugins({
  appUrl,
  deliver,
  paths,
  setup,
  magicLinkTtlMinutes = AUTH_DEFAULTS.magicLinkTtlMinutes,
  claimSeconds,
}: SignInOptions) {
  const { verify } = withDefaults(AUTH_PATHS, paths ?? {});
  const links =
    deliver === undefined
      ? []
      : [
          magicLink({
            expiresIn: magicLinkTtlMinutes * SECONDS_PER_MINUTE,
            storeToken: 'hashed',
            // Links go to the app, which spends the token over GraphQL. The REST verify route is not mounted.
            sendMagicLink: async ({ email, token }, request) => {
              if (setup !== undefined && request !== undefined) {
                await refuseLinkBeforeSetup(request.context);
              }
              await deliver({ email, token, url: `${appUrl}${verify}?token=${encodeURIComponent(token)}` });
            },
          }),
        ];
  const setups = setup === undefined ? [] : [setupPlugin(setup, claimSeconds === undefined ? {} : { claimSeconds })];
  return [bearer(), ...links, ...setups];
}

/**
 * The plugins every server has, with OIDC sign-in and pairing from the app.
 *
 * @param options - The app's links.
 * @param oidc - The app's OIDC options.
 * @returns The plugins.
 */
function oidcPlugins(options: SignInOptions, oidc: OidcOptions) {
  const { appUrl, paths } = options;
  const { login, signedIn } = withDefaults(AUTH_PATHS, paths ?? {});
  return [
    ...linkPlugins(options),
    ...oidcPairingPlugins({ ...oidc, signedInURL: `${appUrl}${signedIn}`, errorURL: `${appUrl}${login}` }),
  ];
}

/**
 * How people sign in: bearer sessions, emailed links, and OIDC with pairing. Never a password.
 *
 * @param options - The app's links, and its OIDC options.
 * @param options.oidc - `false` for a server without OIDC. It has to be said, so that it is never left out by accident.
 * @returns The plugins, to spread into `plugins`.
 */
export function signInPlugins(options: SignInOptions & { oidc: OidcOptions }): ReturnType<typeof oidcPlugins>;
export function signInPlugins(options: SignInOptions & { oidc: false }): ReturnType<typeof linkPlugins>;
export function signInPlugins({ oidc, ...options }: SignInOptions & { oidc: OidcOptions | false }) {
  return oidc === false ? linkPlugins(options) : oidcPlugins(options, oidc);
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
