import { AsyncLocalStorage } from 'node:async_hooks';
import { MS_PER_MINUTE } from '../consts.ts';
import { withDefaults } from '../settings.ts';
import { isPrivateAddress } from './address.ts';
import { PAIRING_DEFAULTS, type PairingSettings } from './defaults.ts';
import { AuthMode } from './mode.ts';

/** One run of `as`: who is asking. */
interface Caller {
  /** The client's address, or undefined when it has none. */
  ip: string | undefined;
  /** Whether its `run` has settled, after which it is never admitted again. */
  isSettled: boolean;
}

/** What `createPairingWindow` decides with. */
export interface PairingWindowOptions {
  /** The server's mode. Only `trusted` opens the window. */
  authMode: AuthMode;
  /** When the server started. */
  startedAt: Date;
  /**
   * Whether the server has a provider paired, from the environment or by pairing. Read on each check until it says
   * true, after which the window stays shut.
   */
  isPaired: () => Promise<boolean>;
  /**
   * Whether the server has any account. Read on each check until it says true, after which the window stays shut:
   * once there is an account only the admin may pair, or a stranger's provider could sign in as that account.
   */
  hasAccounts: () => Promise<boolean>;
}

/** Who may pair an OIDC provider without the admin, in the `trusted` mode, for a while after boot. */
export interface PairingWindow {
  /** When the window shuts, or null when the mode never opens it. */
  readonly endsAt: Date | null;
  /**
   * Runs something as a caller from this address. `isAdmitted` answers for them inside it, however deep. A caller it
   * admits holds the window until `run` settles, and nobody else is admitted meanwhile.
   *
   * `run` returns the whole of the work, as a promise that settles when it is done: once it has settled, the caller is
   * refused, so work it left running (a callback such as Express's `next`, a promise nobody awaits) is never admitted.
   * A `run` that never settles holds the window until it shuts.
   *
   * @param ip - The client's address, as the context factory got it (`req.ip`, which honors `trust proxy`).
   * @param run - What to run.
   * @returns What `run` returned.
   */
  as<Result>(ip: string | undefined, run: () => Result): Result;
  /**
   * Whether the caller `as` is running for may pair without the admin: the mode is `trusted`, the window has not shut,
   * no provider is paired, there is no account, and the address is loopback or private. An app's `canPair` asks it.
   */
  isAdmitted(): Promise<boolean>;
}

/**
 * Builds the trusted mode's pairing window. Build one per process, at boot.
 *
 * @param options - The mode, when the server started, whether a provider is paired and whether there is an account.
 * @param [overrides] - Settings that replace the defaults.
 * @param [now] - The clock, in milliseconds since the epoch. Tests pass their own.
 * @returns The window. Outside `trusted` it admits nobody.
 *
 * @remarks
 * Changing a provider that is paired always needs the admin: the window shuts at the first pairing and does not open
 * again when the provider is unpaired. It shuts as well at the first account, since accounts are linked to a provider
 * by email address. It admits one caller at a time, so two on the LAN at once can't pair two providers. A caller with
 * no address, or one from a public address, is never admitted.
 */
export function createPairingWindow(
  { authMode, startedAt, isPaired, hasAccounts }: PairingWindowOptions,
  overrides: Partial<PairingSettings> = {},
  now: () => number = Date.now,
): PairingWindow {
  const { openMinutes } = withDefaults(PAIRING_DEFAULTS, overrides);
  const endsAt = authMode === AuthMode.Trusted ? new Date(startedAt.getTime() + openMinutes * MS_PER_MINUTE) : null;
  const caller = new AsyncLocalStorage<Caller>();
  let isShut = false;
  // The caller admitted last, until their `as` settles. Taken before the checks are awaited, so a second caller
  // arriving while the first is still pairing is refused rather than admitted on the same answer.
  let holder: Caller | null = null;

  const isAdmitted = async (): Promise<boolean> => {
    const current = caller.getStore();
    const ip = current?.ip;
    const isWithin = endsAt !== null && now() < endsAt.getTime() && isShut === false;
    if (current === undefined || isWithin === false || ip === undefined || isPrivateAddress(ip) === false) {
      return false;
    }
    // Work its run left behind would otherwise take the window after the release, with nothing left to give it back.
    if (current.isSettled) {
      return false;
    }
    const isHeldByAnother = holder !== null && holder !== current;
    if (isHeldByAnother) {
      return false;
    }
    holder = current;
    isShut = (await isPaired()) || (await hasAccounts());
    return isShut === false && current.isSettled === false;
  };

  const as = <Result>(ip: string | undefined, run: () => Result): Result => {
    const current: Caller = { ip, isSettled: false };
    const release = (): void => {
      current.isSettled = true;
      if (holder === current) {
        holder = null;
      }
    };
    try {
      const result = caller.run(current, run);
      Promise.resolve(result).then(release, release);
      return result;
    } catch (error) {
      release();
      throw error;
    }
  };

  return { endsAt, as, isAdmitted };
}
