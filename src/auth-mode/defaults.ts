/** The trusted mode's pairing window. */
export interface PairingSettings {
  /** How long after the server starts the window stays open, while no provider is paired. */
  openMinutes: number;
}

/** What `createPairingWindow` uses when the app overrides nothing. */
export const PAIRING_DEFAULTS: Readonly<PairingSettings> = Object.freeze({
  openMinutes: 10,
});
