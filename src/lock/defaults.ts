// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** Settings for taking the lock. */
export interface LockSettings {
  /** How long to wait for another process to let go: a restarted container can start before the old one has stopped. */
  waitMs: number;
  /** How long to wait between two tries. */
  retryDelayMs: number;
}

/** What taking the lock uses when the app overrides nothing. */
export const LOCK_DEFAULTS: Readonly<LockSettings> = Object.freeze({
  waitMs: 15_000,
  retryDelayMs: 1_000,
});
