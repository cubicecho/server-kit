// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Settings for the HTTP doors and the process behind them. */
export interface HttpSettings {
  /** Largest JSON body /graphql and /mcp accept, as `express.json` reads it. Real operations are a few kB. */
  bodyLimit: string;
  /** How long shutdown lets open requests finish before it cuts them. */
  drainSeconds: number;
  /** How long `cutOff` gets, at the end of the drain, before the connections are cut anyway. */
  cutOffSeconds: number;
  /** How long shutdown may take in all before a hard exit. Keep it under Docker's 10 s, and over `drainSeconds` and `cutOffSeconds` together. */
  shutdownDeadlineSeconds: number;
  /** How long a browser may keep a hashed bundle without asking again. */
  immutableCacheSeconds: number;
}

/** What the HTTP helpers use when the app overrides nothing. */
export const HTTP_DEFAULTS: Readonly<HttpSettings> = Object.freeze({
  bodyLimit: '1mb',
  drainSeconds: 5,
  cutOffSeconds: 1,
  shutdownDeadlineSeconds: 8,
  immutableCacheSeconds: 31_536_000,
});
