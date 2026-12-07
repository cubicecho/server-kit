import postgres from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { IS_DRIVER_3 } from './driver.fixture.ts';
import { connectionOptions } from './index.ts';

const PUBLIC = 'postgres://app:secret@db.example.com:5432/app';
const PRIVATE = 'postgres://app:secret@postgres:5432/app';

describe('connectionOptions', () => {
  it('forces TLS in production to a host that is not private', () => {
    expect(connectionOptions(PUBLIC, true)).toMatchObject({ ssl: 'require' });
  });

  it('leaves TLS alone in development, on a private host, and where the URL states it', () => {
    for (const options of [
      connectionOptions(PUBLIC, false),
      connectionOptions(PRIVATE, true),
      connectionOptions(`${PUBLIC}?sslmode=disable`, true),
    ]) {
      expect(options).not.toHaveProperty('ssl');
    }
  });

  it('keeps the verification the driver settled on, which forcing require would turn off', () => {
    const verified = connectionOptions(`${PUBLIC}?sslrootcert=system`, true);
    expect(verified).not.toHaveProperty('ssl');
    expect(postgres(`${PUBLIC}?sslrootcert=system`, { max: 1, ...verified }).options.ssl).toBe('verify-full');
  });

  it.skipIf(IS_DRIVER_3)('keeps a PGSSLMODE the driver reads', () => {
    vi.stubEnv('PGSSLMODE', 'verify-full');
    try {
      expect(connectionOptions(PUBLIC, true)).not.toHaveProperty('ssl');
      vi.stubEnv('PGSSLMODE', 'prefer');
      expect(connectionOptions(PUBLIC, true)).toMatchObject({ ssl: 'require' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('drops notices, which every boot of idempotent migrations prints', () => {
    const { onnotice } = connectionOptions(PRIVATE, false);
    expect(onnotice()).toBeUndefined();
  });
});
