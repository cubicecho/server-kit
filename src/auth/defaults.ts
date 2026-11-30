// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Session and link lifetimes. */
export interface AuthSettings {
  /** How long a session lasts after it was last used. Long: there is no password to fall back on. */
  sessionTtlDays: number;
  /** How long an emailed sign-in link works. Short: it travels by mail. */
  magicLinkTtlMinutes: number;
}

/** What `authPreset` and `signInPlugins` use when the app overrides nothing. */
export const AUTH_DEFAULTS: Readonly<AuthSettings> = Object.freeze({
  sessionTtlDays: 30,
  magicLinkTtlMinutes: 15,
});

/** The app's pages a sign-in passes through, as paths under `appUrl`. */
export interface AuthPaths {
  /** The sign-in page, where a failed sign-in goes. */
  login: string;
  /** Spends an emailed link's token. */
  verify: string;
  /** Spends the one-time token an OIDC sign-in ends in. */
  signedIn: string;
}

/** Where those pages are when the app overrides nothing. */
export const AUTH_PATHS: Readonly<AuthPaths> = Object.freeze({
  login: '/login',
  verify: '/auth/verify',
  signedIn: '/auth/sso',
});
