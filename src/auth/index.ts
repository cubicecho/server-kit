// The limiter lives in /rate-limit, which loads no auth package. /auth keeps exporting it for the servers that import it here.
export {
  createRateLimiter,
  RATE_LIMIT_DEFAULTS,
  type RateLimiter,
  type RateLimitSettings,
  type ThrottleContext,
  throttle,
} from '../rate-limit/index.ts';
export {
  API_KEY_PREFIX_PATTERN,
  type ApiKeyGetterContext,
  type ApiKeyPrefixOptions,
  apiKeyOptions,
  bearerApiKey,
  bearerRefusal,
} from './api-keys.ts';
export {
  AUTH_DEFAULTS,
  AUTH_PATHS,
  type AuthPaths,
  type AuthSettings,
  SETUP_DEFAULTS,
  type SetupSettings,
} from './defaults.ts';
export { type MagicLink, type OidcOptions, type SignInOptions, sendsMagicLinks, signInPlugins } from './plugins.ts';
export { type AuthPresetOptions, type AuthTables, authPreset } from './preset.ts';
export {
  type AuthInstance,
  asSetupRefusal,
  type Claim,
  claimInstance,
  createSetupGate,
  isSetUp,
  type SetupEnvironment,
  type SetupGate,
  type SetupGateOptions,
  SetupRefusal,
  type SignedIn,
  setupNotice,
  setupProblem,
  setupRefused,
} from './setup.ts';
export { createSignInLink, type SignInLink, signInLinkUrl, spendSignInLink } from './sign-in-links.ts';
