import { requiresSsl } from './ssl.ts';

/** What a postgres-js client is given besides its URL. */
export interface ConnectionOptions {
  /** Present when TLS has to be forced on. */
  ssl?: 'require';
  /** Drops notices. */
  onnotice: () => void;
}

/**
 * The postgres-js options a server connects with.
 *
 * @param url - The connection string.
 * @param isProduction - Whether to force TLS to a host that is not private.
 * @returns The options, to spread beside `url`.
 *
 * @remarks
 * Idempotent migrations emit a NOTICE on every boot, and printing it makes a healthy restart look like a failure.
 */
export function connectionOptions(url: string, isProduction: boolean): ConnectionOptions {
  const mustForceSsl = isProduction && requiresSsl(url);
  return { onnotice: () => {}, ...(mustForceSsl ? { ssl: 'require' } : {}) };
}
