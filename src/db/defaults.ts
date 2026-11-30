// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Settings for reaching Postgres at boot. */
export interface DatabaseSettings {
  /** How long boot waits for Postgres before giving up. */
  connectTimeoutMs: number;
  /** The wait before the first retry. */
  firstRetryDelayMs: number;
  /** The longest wait between two retries. */
  maxRetryDelayMs: number;
  /** How much the wait grows after each failed attempt. */
  retryBackoffFactor: number;
}

/** What boot uses when the app overrides nothing. */
export const DATABASE_DEFAULTS: Readonly<DatabaseSettings> = Object.freeze({
  connectTimeoutMs: 60_000,
  firstRetryDelayMs: 500,
  maxRetryDelayMs: 5_000,
  retryBackoffFactor: 2,
});
