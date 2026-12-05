import { afterEach, describe, expect, it, vi } from 'vitest';
import { consoleLogger, fromPino } from './index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('consoleLogger', () => {
  it('writes each level to its console method, the message alone when there are no fields', () => {
    const printed = (['info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    consoleLogger.info('[db] a');
    consoleLogger.warn('[db] b');
    consoleLogger.error('[db] c');
    expect(printed.map((spy) => spy.mock.calls)).toEqual([[['[db] a']], [['[db] b']], [['[db] c']]]);
  });

  it('prints the fields, then the error whole, so Node shows its stack and causes', () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('outer', { cause: new Error('inner') });
    consoleLogger.error('[server] shutdown failed', { signal: 'SIGTERM', error });
    expect(print).toHaveBeenCalledWith('[server] shutdown failed', { signal: 'SIGTERM' }, error);
    consoleLogger.error('[health] Postgres did not answer', { error });
    expect(print).toHaveBeenLastCalledWith('[health] Postgres did not answer', error);
  });
});

describe('fromPino', () => {
  /**
   * A pino stand-in that records what each level is called with.
   *
   * @returns It, and its calls.
   */
  function fakePino() {
    const calls: unknown[][] = [];
    const record =
      (level: string) =>
      (...args: unknown[]) =>
        calls.push([level, ...args]);
    return { pino: { info: record('info'), warn: record('warn'), error: record('error') }, calls };
  }

  it("calls pino with (fields, message), at the same level, and an error as pino's err", () => {
    const { pino, calls } = fakePino();
    const log = fromPino(pino);
    const error = new Error('outer', { cause: new Error('inner') });
    log.info('[db] created database "app"', { database: 'app' });
    log.warn('[db] retrying');
    log.error('[health] Postgres did not answer', { error });
    expect(calls).toEqual([
      ['info', { database: 'app' }, '[db] created database "app"'],
      ['warn', {}, '[db] retrying'],
      ['error', { err: error }, '[health] Postgres did not answer'],
    ]);
  });

  it('keeps the logger as this, as a pino logger needs', () => {
    const seen: unknown[] = [];
    const pino = {
      info(this: unknown) {
        seen.push(this);
      },
      warn() {},
      error() {},
    };
    fromPino(pino).info('x');
    expect(seen).toEqual([pino]);
  });
});
