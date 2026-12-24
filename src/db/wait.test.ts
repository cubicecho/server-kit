import { describe, expect, it, vi } from 'vitest';
import { recordingLogger } from '../log/recorder.fixture.ts';
import { coded, hangUps } from './errors.fixture.ts';
import { errorCode } from './errors.ts';
import { waitForDatabase } from './wait.ts';

const FAST = { firstRetryDelayMs: 1, maxRetryDelayMs: 2, connectTimeoutMs: 1000 };

/**
 * A database that fails with each failure in turn, then answers.
 *
 * @param failures - What it throws, in turn.
 * @returns The database.
 */
function flaky(failures: unknown[]) {
  const execute = vi.fn(async () => {
    const failure = failures.shift();
    if (failure !== undefined) {
      throw failure;
    }
    return [];
  });
  return { execute };
}

describe('waitForDatabase', () => {
  it('resolves at once when Postgres answers', async () => {
    const db = flaky([]);
    await waitForDatabase(db, FAST, recordingLogger());
    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('retries while Postgres is still starting, reading the code Drizzle wraps', async () => {
    const db = flaky([coded('ECONNREFUSED'), new Error('Failed query', { cause: coded('57P03') })]);
    const log = recordingLogger();
    await waitForDatabase(db, FAST, log);
    expect(db.execute).toHaveBeenCalledTimes(3);
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: '[db] Postgres is not answering yet (ECONNREFUSED), retrying in 1 ms',
        fields: { reason: 'ECONNREFUSED', code: 'ECONNREFUSED', delayMs: 1 },
      },
      {
        level: 'warn',
        message: '[db] Postgres is not answering yet (57P03), retrying in 2 ms',
        fields: { reason: '57P03', code: '57P03', delayMs: 2 },
      },
    ]);
  });

  it.each(hangUps)('retries when the server hangs up on $driver, and says why', async ({ error, reason, fields }) => {
    const db = flaky([error]);
    const log = recordingLogger();

    await waitForDatabase(db, FAST, log);

    expect(db.execute).toHaveBeenCalledTimes(2);
    // Strict, since a key set to undefined is printed.
    expect(log.lines).toStrictEqual([
      {
        level: 'warn',
        message: `[db] Postgres is not answering yet (${reason}), retrying in 1 ms`,
        fields: { ...fields, delayMs: 1 },
      },
    ]);
  });

  it('retries a node-postgres hang-up that nothing wraps', async () => {
    const db = flaky([new Error('Connection terminated unexpectedly')]);

    await waitForDatabase(db, FAST, recordingLogger());

    expect(db.execute).toHaveBeenCalledTimes(2);
  });

  it.each(hangUps)('gives up with the last error when $driver is still hung up on at the end', async ({ error }) => {
    const db = { execute: vi.fn(async () => Promise.reject(error)) };

    await expect(waitForDatabase(db, { ...FAST, connectTimeoutMs: 20 }, recordingLogger())).rejects.toBe(error);

    expect(db.execute.mock.calls.length).toBeGreaterThan(1);
  });

  it('does not wait on another failure that has no code', async () => {
    const failure = new Error('Failed query', { cause: new Error('Connection terminated') });
    const db = flaky([failure]);

    await expect(waitForDatabase(db, FAST, recordingLogger())).rejects.toBe(failure);

    expect(db.execute).toHaveBeenCalledTimes(1);
  });

  it('does not wait on a failure that waiting will not cure', async () => {
    const wrongPassword = coded('28P01');
    await expect(waitForDatabase(flaky([wrongPassword]), FAST, recordingLogger())).rejects.toBe(wrongPassword);
  });

  it('gives up with the last error once the time is up', async () => {
    const refused = coded('ECONNREFUSED');
    const db = flaky([refused, refused]);
    await expect(waitForDatabase(db, { ...FAST, connectTimeoutMs: 0 }, recordingLogger())).rejects.toBe(refused);
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
});

describe('errorCode', () => {
  it('is undefined for a thrown value that carries none', () => {
    expect(errorCode(new Error('plain'))).toBeUndefined();
    expect(errorCode('a string')).toBeUndefined();
  });
});
