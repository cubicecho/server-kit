// Every value someone might tune, as plain data. Nothing here computes, reads the environment or imports.

/** How long a name may be. */
export interface NameSettings {
  /** The longest name, in characters, after trimming. */
  maxLength: number;
}

/** What `nameSchema` uses when the app overrides nothing. */
export const NAME_DEFAULTS: Readonly<NameSettings> = Object.freeze({
  maxLength: 64,
});
