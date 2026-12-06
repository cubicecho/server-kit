import { z } from 'zod';
import { DatabaseBootError } from '../db/errors.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { AUTH_MODES, AuthMode, DEFAULT_AUTH_MODE } from './mode.ts';

/**
 * Thrown at boot when the auth mode cannot be used: an unknown value, a mode the server doesn't offer, or `off` on a
 * public address. A `DatabaseBootError`, so `index.ts` prints its message as a sentence: it says what to set.
 */
export class AuthModeError extends DatabaseBootError {
  override name = 'AuthModeError';
}

/** Variables that look like they set a mode but do nothing: each app reads its own prefixed one. */
const STRAY_VARIABLES = ['AUTH_MODE', 'SECURE_LOCAL_NET'] as const;

/**
 * The schema for an auth mode as an environment variable holds it: unset or empty is `secure`, and anything else
 * must be one of the modes. Never a fallback for an unknown value.
 */
export const authModeSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z
    .enum([AuthMode.Secure, AuthMode.Trusted, AuthMode.Off], {
      error: () => `must be one of ${AUTH_MODES.join(', ')}`,
    })
    .default(DEFAULT_AUTH_MODE),
);

/** What `parseAuthMode` checks a value against. */
export interface ParseAuthModeOptions {
  /** The variable the app read it from, such as `NOTES_AUTH_MODE`, named in the error. */
  variable: string;
  /**
   * The modes this server offers. A multi-user server offers only `secure`.
   *
   * @defaultValue every mode
   */
  offered?: readonly AuthMode[];
}

/**
 * Reads a server's auth mode from the value of its own prefixed variable, which the app reads and passes.
 *
 * @param value - The variable's value: `process.env.NOTES_AUTH_MODE`, unset or empty for `secure`.
 * @param options - The variable's name and the modes the server offers.
 * @returns The mode.
 * @throws {@link AuthModeError} for a value that is not a mode, or a mode the server doesn't offer, naming the ones
 *   it does.
 */
export function parseAuthMode(
  value: string | undefined,
  { variable, offered = AUTH_MODES }: ParseAuthModeOptions,
): AuthMode {
  const allowed = offered.join(', ');
  const parsed = authModeSchema.safeParse(value);
  if (parsed.success === false) {
    throw new AuthModeError(`${variable} is "${value}", which is not an auth mode. Set it to one of: ${allowed}.`);
  }
  if (offered.includes(parsed.data) === false) {
    throw new AuthModeError(
      `${variable} is "${parsed.data}", which this server does not offer. Set it to one of: ${allowed}.`,
    );
  }
  return parsed.data;
}

/**
 * Warns about variables that look like they set the auth mode but are read by nothing: an unprefixed `AUTH_MODE`
 * (so a shared `.env` opens no server by accident) and the retired `SECURE_LOCAL_NET`.
 *
 * @param env - The app's environment, such as `process.env`. The kit reads none itself.
 * @param variable - The app's own variable, such as `NOTES_AUTH_MODE`, named in the warning.
 * @param [log] - Told once per stray variable, as a `warn` with `variable` in its fields. `consoleLogger` unless given.
 */
export function warnStrayAuthVariables(
  env: Readonly<Record<string, string | undefined>>,
  variable: string,
  log: Logger = consoleLogger,
): void {
  for (const stray of STRAY_VARIABLES) {
    if (env[stray] !== undefined && stray !== variable) {
      log.warn(`[auth] ${stray} is set but does nothing. This server reads its auth mode from ${variable}.`, {
        variable: stray,
      });
    }
  }
}
