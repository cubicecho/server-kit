import { describe, expect, it } from 'vitest';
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

  it('drops notices, which every boot of idempotent migrations prints', () => {
    const { onnotice } = connectionOptions(PRIVATE, false);
    expect(onnotice()).toBeUndefined();
  });
});
