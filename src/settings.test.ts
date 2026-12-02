import { describe, expect, it } from 'vitest';
import { hostnameOf, withDefaults } from './settings.ts';

describe('withDefaults', () => {
  const DEFAULTS: Readonly<{ waitMs: number; retryDelayMs: number }> = { waitMs: 15_000, retryDelayMs: 1000 };

  it('keeps a default an override leaves undefined, and takes the rest', () => {
    expect(withDefaults(DEFAULTS, { waitMs: undefined, retryDelayMs: 5 })).toEqual({ waitMs: 15_000, retryDelayMs: 5 });
  });

  it('keeps a zero, which is a setting', () => {
    expect(withDefaults(DEFAULTS, { waitMs: 0 }).waitMs).toBe(0);
  });
});

describe('hostnameOf', () => {
  it('lowercases, drops IPv6 brackets, and keeps nothing of a credential', () => {
    expect(hostnameOf('postgres://u:p@DB.Example.com:5432/app')).toBe('db.example.com');
    expect(hostnameOf('http://[FD00::1]:8080/')).toBe('fd00::1');
  });

  it('is null for what does not parse', () => {
    expect(hostnameOf('not a url')).toBeNull();
  });
});
