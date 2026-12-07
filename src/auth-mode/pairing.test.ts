import { describe, expect, it } from 'vitest';
import { MS_PER_MINUTE } from '../consts.ts';
import { AuthMode, createPairingWindow, PAIRING_DEFAULTS } from './index.ts';

const STARTED_AT = new Date('2026-12-06T12:00:00Z');
const LAN = '192.168.1.20';

/**
 * A window with a clock, a paired switch and an accounts switch the test moves.
 *
 * @param authMode - The server's mode.
 * @returns The window, the clock in minutes after boot, and the switches.
 */
function windowFor(authMode: AuthMode) {
  const state = { minutes: 0, paired: false, accounts: false, asked: 0 };
  const window = createPairingWindow(
    {
      authMode,
      startedAt: STARTED_AT,
      isPaired: async () => {
        state.asked += 1;
        return state.paired;
      },
      hasAccounts: async () => {
        state.asked += 1;
        return state.accounts;
      },
    },
    {},
    () => STARTED_AT.getTime() + state.minutes * MS_PER_MINUTE,
  );
  const admits = (ip: string | undefined) => window.as(ip, () => window.isAdmitted());
  return { window, state, admits };
}

describe('createPairingWindow', () => {
  it('admits a private address in trusted while nothing is paired', async () => {
    const { window, admits } = windowFor(AuthMode.Trusted);
    expect(window.endsAt).toEqual(new Date(STARTED_AT.getTime() + PAIRING_DEFAULTS.openMinutes * MS_PER_MINUTE));
    expect(await admits(LAN)).toBe(true);
    expect(await admits('127.0.0.1')).toBe(true);
  });

  it('never opens in secure or off', async () => {
    for (const mode of [AuthMode.Secure, AuthMode.Off]) {
      const { window, admits, state } = windowFor(mode);
      expect(window.endsAt).toBeNull();
      expect(await admits(LAN)).toBe(false);
      expect(state.asked).toBe(0);
    }
  });

  it('refuses a public address, and a caller with none, without asking whether anything is paired', async () => {
    const { admits, state } = windowFor(AuthMode.Trusted);
    expect(await admits('203.0.113.9')).toBe(false);
    expect(await admits(undefined)).toBe(false);
    expect(state.asked).toBe(0);
  });

  it('admits nobody outside as', async () => {
    const { window } = windowFor(AuthMode.Trusted);
    expect(await window.isAdmitted()).toBe(false);
  });

  it('shuts when its time is up', async () => {
    const { admits, state } = windowFor(AuthMode.Trusted);
    state.minutes = PAIRING_DEFAULTS.openMinutes - 1;
    expect(await admits(LAN)).toBe(true);
    state.minutes = PAIRING_DEFAULTS.openMinutes;
    expect(await admits(LAN)).toBe(false);
  });

  it('shuts at the first pairing, and stays shut when the provider is unpaired', async () => {
    const { admits, state } = windowFor(AuthMode.Trusted);
    state.paired = true;
    expect(await admits(LAN)).toBe(false);
    state.paired = false;
    expect(await admits(LAN)).toBe(false);
    expect(state.asked).toBe(1);
  });

  it('admits nobody once there is an account, though nothing is paired', async () => {
    const { admits, state } = windowFor(AuthMode.Trusted);
    state.accounts = true;
    expect(await admits(LAN)).toBe(false);
    expect(await admits('127.0.0.1')).toBe(false);
  });

  it('shuts for good at the first account', async () => {
    const { admits, state } = windowFor(AuthMode.Trusted);
    expect(await admits(LAN)).toBe(true);
    state.accounts = true;
    expect(await admits(LAN)).toBe(false);
    state.accounts = false;
    expect(await admits(LAN)).toBe(false);
  });

  it('admits one caller at a time, so two at once cannot both pair', async () => {
    const { window, state } = windowFor(AuthMode.Trusted);
    let finishPairing = () => {};
    const paired = new Promise<void>((resolve) => {
      finishPairing = resolve;
    });
    const pair = (ip: string) =>
      window.as(ip, async () => {
        const isAdmitted = await window.isAdmitted();
        if (isAdmitted) {
          await paired;
          state.paired = true;
        }
        return isAdmitted;
      });
    const both = Promise.all([pair(LAN), pair('192.168.1.21')]);
    finishPairing();
    expect(await both).toEqual([true, false]);
    expect(await window.as(LAN, () => window.isAdmitted())).toBe(false);
  });

  it('lets the next caller in when the one admitted finishes without pairing', async () => {
    const { window, admits } = windowFor(AuthMode.Trusted);
    await expect(
      window.as(LAN, async () => {
        expect(await window.isAdmitted()).toBe(true);
        expect(await window.isAdmitted()).toBe(true);
        throw new Error('The provider refused');
      }),
    ).rejects.toThrow('The provider refused');
    expect(await admits('192.168.1.21')).toBe(true);
  });

  it('refuses work that outlives its run, so it cannot hold the window for good', async () => {
    const { window, admits } = windowFor(AuthMode.Trusted);
    let lateAnswer: Promise<boolean> = Promise.resolve(true);
    // As `app.use((req, res, next) => pairing.as(req.ip, next))` would: run returns while its work goes on.
    window.as(LAN, () => {
      lateAnswer = new Promise<void>((later) => setTimeout(later, 5)).then(() => window.isAdmitted());
    });
    expect(await lateAnswer).toBe(false);
    expect(await admits('192.168.1.21')).toBe(true);
  });

  it('refuses a continuation left behind by a run that has settled', async () => {
    const { window, admits } = windowFor(AuthMode.Trusted);
    let lateAnswer: Promise<boolean> = Promise.resolve(true);
    await window.as(LAN, async () => {
      expect(await window.isAdmitted()).toBe(true);
      lateAnswer = new Promise<void>((later) => setTimeout(later, 5)).then(() => window.isAdmitted());
    });
    expect(await lateAnswer).toBe(false);
    expect(await admits('192.168.1.21')).toBe(true);
  });

  it('takes a longer or shorter window', async () => {
    const window = createPairingWindow(
      {
        authMode: AuthMode.Trusted,
        startedAt: STARTED_AT,
        isPaired: async () => false,
        hasAccounts: async () => false,
      },
      { openMinutes: 2 },
    );
    expect(window.endsAt).toEqual(new Date(STARTED_AT.getTime() + 2 * MS_PER_MINUTE));
  });
});
