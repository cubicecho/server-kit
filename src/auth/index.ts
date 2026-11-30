export {
  AUTH_DEFAULTS,
  AUTH_PATHS,
  type AuthPaths,
  type AuthSettings,
  RATE_LIMIT_DEFAULTS,
  type RateLimitSettings,
} from './defaults.ts';
export { type MagicLink, type OidcOptions, type SignInOptions, sendsMagicLinks, signInPlugins } from './plugins.ts';
export { type AuthPresetOptions, type AuthTables, authPreset } from './preset.ts';
export { createRateLimiter, type RateLimiter, type ThrottleContext, throttle } from './rate-limit.ts';
