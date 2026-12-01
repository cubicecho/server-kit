// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Session and link lifetimes. */
export interface AuthSettings {
  /** How long a session lasts after it was last used. Long: there is no password to fall back on. */
  sessionTtlDays: number;
  /** How long an emailed sign-in link works. Short: it travels by mail. */
  magicLinkTtlMinutes: number;
  /** How long a link for another device, or from the recovery command, works. */
  signInLinkTtlMinutes: number;
}

/** What `authPreset` and `signInPlugins` use when the app overrides nothing. */
export const AUTH_DEFAULTS: Readonly<AuthSettings> = Object.freeze({
  sessionTtlDays: 30,
  magicLinkTtlMinutes: 15,
  signInLinkTtlMinutes: 15,
});

/** The app's pages a sign-in passes through, as paths under `appUrl`. */
export interface AuthPaths {
  /** The sign-in page, where a failed sign-in goes. */
  login: string;
  /** Spends an emailed link's token. */
  verify: string;
  /** Spends the one-time token an OIDC sign-in ends in. */
  signedIn: string;
  /** Spends the token of a link for another device, which is in the URL's fragment. */
  link: string;
}

/** Where those pages are when the app overrides nothing. */
export const AUTH_PATHS: Readonly<AuthPaths> = Object.freeze({
  login: '/login',
  verify: '/auth/verify',
  signedIn: '/auth/sso',
  link: '/auth/link',
});

/** Setting up an instance that has no account. */
export interface SetupSettings {
  /** How long after the server starts an open setup stays open. */
  openMinutes: number;
  /** The shortest code an operator may choose, in characters. */
  minCodeLength: number;
  /** How long one claim keeps others out, should the process die part way. */
  claimSeconds: number;
}

/** What `createSetupGate`, `setupProblem` and `setupPlugin` use when the app overrides nothing. */
export const SETUP_DEFAULTS: Readonly<SetupSettings> = Object.freeze({
  openMinutes: 15,
  minCodeLength: 16,
  claimSeconds: 60,
});

/** The sign-in throttle. */
export interface RateLimitSettings {
  /** Attempts allowed per key inside one window. */
  maxAttempts: number;
  /** How long an attempt counts against its key. */
  windowMinutes: number;
  /** Past this many keys, a hit sweeps out the ones whose window has passed. */
  sweepAtKeys: number;
}

/** What `createRateLimiter` uses when the app overrides nothing. */
export const RATE_LIMIT_DEFAULTS: Readonly<RateLimitSettings> = Object.freeze({
  maxAttempts: 5,
  windowMinutes: 15,
  sweepAtKeys: 10_000,
});
