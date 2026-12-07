import { inspect } from 'node:util';
import { DrizzleQueryError } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consoleLogger, fromPino, serializeError } from './index.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A driver's error as postgres-js throws one: its `detail`, `where` and parameters quote the row.
 *
 * @returns The error, inside drizzle's failed query, inside a wrapper.
 */
function driverError() {
  const driver = Object.assign(new Error('duplicate key value violates unique constraint "users_email"'), {
    name: 'PostgresError',
    code: '23505',
    severity: 'ERROR',
    detail: 'Key (email)=(hunter2@example.com) already exists.',
    where: 'SQL function "save" statement 1 with hunter2',
    query: 'insert into "users" values ($1)',
    parameters: ['hunter2'],
  });
  const failed = new DrizzleQueryError('insert into "users" values ($1)', ['hunter2'], driver);
  return new Error('could not save', { cause: failed });
}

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

describe('serializeError', () => {
  it('keeps the name, message, code and frames of each error of the chain, and nothing else', () => {
    const serialized = serializeError(driverError());
    expect(serialized).toMatchObject({
      name: 'Error',
      message: 'could not save',
      cause: {
        name: 'DrizzleQueryError',
        message: 'Failed query: insert into "users" values ($1)',
        cause: { name: 'PostgresError', code: '23505', message: expect.stringContaining('users_email') },
      },
    });
    expect(serialized.stack).toMatch(/^Error: could not save\n\s+at .*log\.test\.ts/);
    expect(Object.keys(serialized.cause?.cause ?? {}).sort()).toEqual(['code', 'message', 'name', 'stack']);
    expect(inspect(serialized, { depth: null })).not.toContain('hunter2');
  });

  it("follows a GraphQLError's originalError, stops at a cycle, and keeps at most ten", () => {
    const wrapped = new GraphQLError('Unexpected error.', { originalError: new Error('the database is on fire') });
    expect(serializeError(wrapped).cause?.message).toBe('the database is on fire');
    const inner = new Error('a');
    const outer = new Error('b', { cause: inner });
    inner.cause = outer;
    expect(serializeError(outer).cause?.cause).toBeUndefined();
    let deep = new Error('0');
    for (let index = 1; index < 20; index += 1) {
      deep = new Error(String(index), { cause: deep });
    }
    let depth = 0;
    for (let link = serializeError(deep).cause; link !== undefined; link = link.cause) {
      depth += 1;
    }
    expect(depth).toBe(9);
  });

  it('describes a thrown value that is not an Error, and hands back what it made', () => {
    expect(serializeError('no')).toEqual({ name: 'string', message: 'no', stack: 'no' });
    const once = serializeError(new Error('x'));
    expect(serializeError(once)).toBe(once);
  });

  it('describes a thrown object with no prototype by its tag', () => {
    expect(serializeError(Object.create(null))).toEqual({
      name: 'object',
      message: '[object Object]',
      stack: '[object Object]',
    });
  });

  it('describes an error whose message, name, stack, code or cause cannot be read', () => {
    const hostile = new Error('kept');
    for (const key of ['message', 'name', 'stack', 'code', 'cause']) {
      Object.defineProperty(hostile, key, {
        get: () => {
          throw new Error(`no ${key}`);
        },
      });
    }
    expect(serializeError(hostile)).toEqual({ name: 'Error', message: '', stack: 'Error: ' });
  });

  it('describes an error whose constructor is gone', () => {
    const orphan = new Error('no class');
    Object.defineProperty(orphan, 'constructor', { value: undefined });
    expect(serializeError(orphan)).toMatchObject({ name: 'Error', message: 'no class' });
  });

  it('describes a revoked proxy, as an Error or not, with a fixed placeholder', () => {
    const { proxy: revokedError, revoke: revokeError } = Proxy.revocable(new Error('gone'), {});
    revokeError();
    const { proxy: revokedObject, revoke: revokeObject } = Proxy.revocable({}, {});
    revokeObject();
    const unserializable = { name: 'unknown', message: '[unserializable]', stack: 'unknown: [unserializable]' };
    expect(serializeError(revokedError)).toEqual(unserializable);
    expect(serializeError(revokedObject)).toEqual(unserializable);
    expect(serializeError(new Error('outer', { cause: revokedError }))).toMatchObject({ message: 'outer' });
  });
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

  it('prints the fields, then the error chain as text, with its frames', () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('outer', { cause: new Error('inner') });
    consoleLogger.error('[server] shutdown failed', { signal: 'SIGTERM', error });
    expect(print).toHaveBeenCalledWith(
      '[server] shutdown failed',
      { signal: 'SIGTERM' },
      expect.stringMatching(/^Error: outer\n\s+at [\s\S]*\nCaused by: Error: inner\n\s+at /),
    );
  });

  it("prints a driver's error without its detail, where or parameters", () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    consoleLogger.error('[health] Postgres did not answer', { error: driverError() });
    const printed = inspect(print.mock.calls, { depth: null });
    expect(printed).not.toContain('hunter2');
    expect(printed).toContain('users_email" (23505)');
    expect(printed).toContain('insert into "users" values ($1)');
  });
  it('logs a thrown value it cannot describe rather than throwing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    consoleLogger.error('failed', { error: Object.create(null) });
    expect(error).toHaveBeenCalledWith('failed', '[object Object]');
  });
});

describe('fromPino', () => {
  it("calls pino with (fields, message), at the same level, and the error, serialized, as pino's err", () => {
    const { pino, calls } = fakePino();
    const log = fromPino(pino);
    const error = new Error('outer', { cause: new Error('inner') });
    log.info('[db] created database "app"', { database: 'app' });
    log.warn('[db] retrying');
    log.error('[health] Postgres did not answer', { error });
    expect(calls).toEqual([
      ['info', { database: 'app' }, '[db] created database "app"'],
      ['warn', {}, '[db] retrying'],
      ['error', { err: serializeError(error) }, '[health] Postgres did not answer'],
    ]);
  });

  it("hands pino a driver's error without its detail, where or parameters", () => {
    const { pino, calls } = fakePino();
    fromPino(pino).error('[health] Postgres did not answer', { error: driverError() });
    expect(calls[0]?.[1]).toMatchObject({ err: { cause: { cause: { code: '23505' } } } });
    expect(inspect(calls, { depth: null })).not.toContain('hunter2');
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
