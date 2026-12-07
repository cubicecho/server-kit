import { EventEmitter } from 'node:events';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordingLogger } from '../log/recorder.fixture.ts';
import {
  DatabaseLockError,
  DatabaseLockErrorCode,
  DEFAULT_LOCK_ADVICE,
  holdPostgresLock,
  type LockOptions,
  type LockSession,
} from './index.ts';

const FAST = { waitMs: 50, retryDelayMs: 5 };
/** How long PGlite may take to start while every other test file runs. */
const PGLITE_START_MS = 30_000;

/** A connection whose tries for the lock answer in turn, the last one again and again. */
class FakeSession extends EventEmitter implements LockSession {
  readonly queries: unknown[][] = [];
  readonly tries: (boolean | Error)[];
  holder: Record<string, unknown>[] | Error = [{ pid: 7, address: '10.0.0.5' }];
  refusesConnection = false;
  endCount = 0;

  constructor(...tries: (boolean | Error)[]) {
    super();
    this.tries = tries;
  }

  async connect() {
    if (this.refusesConnection) {
      throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    }
  }

  async query(text: string, values: unknown[]) {
    this.queries.push([text, ...values]);
    if (text.includes('pg_locks')) {
      if (this.holder instanceof Error) {
        throw this.holder;
      }
      return { rows: this.holder };
    }
    const answer = this.tries.length > 1 ? this.tries.shift() : this.tries[0];
    if (answer instanceof Error) {
      throw answer;
    }
    return { rows: [{ locked: answer }] };
  }

  async end() {
    this.endCount += 1;
    this.emit('end');
  }
}

/**
 * Takes the lock as `demo`, with fast timings and recorded callbacks.
 *
 * @param session - The connection.
 * @param [options] - Options that replace those.
 * @returns The attempt, and its `onLost` and `log`.
 */
function hold(session: LockSession, options: Partial<LockOptions> = {}) {
  const onLost = vi.fn();
  const log = recordingLogger();
  const promise = holdPostgresLock(session, { app: 'demo', key: 'demo', onLost, log, ...FAST, ...options });
  return { promise, onLost, log };
}

describe('holdPostgresLock', () => {
  it('takes a free lock, and ends the connection to let it go', async () => {
    const session = new FakeSession(true);
    const { promise, onLost, log } = hold(session);
    const release = await promise;
    expect(session.queries).toEqual([[expect.stringContaining('hashtext'), 'demo']]);
    await release();
    expect(session.endCount).toBe(1);
    expect(onLost).not.toHaveBeenCalled();
    expect(log.lines).toEqual([]);
  });

  it('can be let go of twice', async () => {
    const session = new FakeSession(true);
    const release = await hold(session).promise;
    await Promise.all([release(), release()]);
    expect(session.endCount).toBe(1);
  });

  it('takes a bigint key as it is', async () => {
    const session = new FakeSession(true);
    await hold(session, { key: 4711n }).promise;
    expect(session.queries).toEqual([[expect.not.stringContaining('hashtext'), '4711']]);
  });

  it('waits for a holder that stops, and says so once', async () => {
    const session = new FakeSession(false, false, true);
    const { promise, log } = hold(session);
    await promise;
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: expect.stringContaining('Postgres process 7, connected from 10.0.0.5'),
        fields: { holder: 'Postgres process 7, connected from 10.0.0.5', waitMs: FAST.waitMs },
      },
    ]);
  });

  it('refuses when the holder stays, says who it is, and closes the connection', async () => {
    const session = new FakeSession(false);
    const { promise } = hold(session, { advice: 'Stop the other container.' });
    const error = await promise.catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DatabaseLockError);
    expect(error).toMatchObject({
      code: DatabaseLockErrorCode.InUse,
      message: expect.stringMatching(/Another demo .*Postgres process 7.*Stop the other container\./),
    });
    expect(session.endCount).toBe(1);
  });

  it('says what to do when the app gives no advice, and nothing more when it gives none', async () => {
    const plain = await hold(new FakeSession(false, true), { waitMs: 0 }).promise.catch((caught: unknown) => caught);
    expect((plain as Error).message).toContain(DEFAULT_LOCK_ADVICE);
    const bare = await hold(new FakeSession(false, true), { waitMs: 0, advice: '' }).promise.catch(
      (caught: unknown) => caught,
    );
    expect((bare as Error).message).toMatch(/only one may\.$/);
  });

  it('refuses at once when told not to wait', async () => {
    const session = new FakeSession(false, true);
    await expect(hold(session, { waitMs: 0 }).promise).rejects.toMatchObject({ code: DatabaseLockErrorCode.InUse });
  });

  it('refuses even when it cannot read who holds it', async () => {
    const session = new FakeSession(false);
    session.holder = new Error('permission denied');
    await expect(hold(session, { waitMs: 0 }).promise).rejects.toMatchObject({ code: DatabaseLockErrorCode.InUse });
    session.holder = [];
    await expect(hold(new FakeSession(false), { waitMs: 0 }).promise).rejects.toBeInstanceOf(DatabaseLockError);
  });

  it("passes on the driver's own errors, and closes the connection", async () => {
    const unreachable = new FakeSession(true);
    unreachable.refusesConnection = true;
    await expect(hold(unreachable).promise).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    const failing = new FakeSession(new Error('no such function'));
    await expect(hold(failing).promise).rejects.toThrow('no such function');
    expect(failing.endCount).toBe(1);
  });

  it.each([
    ['an error', (session: FakeSession) => session.emit('error', new Error('terminated')), 'terminated'],
    ['an end', (session: FakeSession) => session.emit('end'), 'the connection ended'],
  ])('tells once when the connection drops with %s', async (_label, drop, reason) => {
    const session = new FakeSession(true);
    const { promise, onLost } = hold(session);
    await promise;
    drop(session);
    session.emit('error', new Error('again'));
    session.emit('end');
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost.mock.calls[0]?.[0]).toMatchObject({
      code: DatabaseLockErrorCode.Lost,
      message: expect.stringContaining(reason),
    });
  });

  it("logs an onLost that throws, rather than throw it out of the connection's listener", async () => {
    const session = new FakeSession(true);
    const { promise, onLost, log } = hold(session);
    onLost.mockImplementation(() => {
      throw new Error('cannot stop');
    });
    await promise;
    expect(() => session.emit('end')).not.toThrow();
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(log.lines).toContainEqual({
      level: 'error',
      message: '[db] onLost threw while handling the lost database lock',
      fields: { error: expect.objectContaining({ message: 'cannot stop' }) },
    });
  });

  it('tells of no loss while it is taking the lock or letting it go', async () => {
    const session = new FakeSession(new Error('terminated'));
    const taking = hold(session);
    session.emit('error', new Error('terminated'));
    await expect(taking.promise).rejects.toThrow('terminated');
    expect(taking.onLost).not.toHaveBeenCalled();

    const held = new FakeSession(true);
    const { promise, onLost } = hold(held);
    const release = await promise;
    const releasing = release();
    held.emit('error', new Error('terminated'));
    await releasing;
    held.emit('end');
    expect(onLost).not.toHaveBeenCalled();
  });

  it('tells when the connection drops as the lock is taken', async () => {
    const session = new FakeSession(true);
    const query = session.query.bind(session);
    session.query = async (text, values) => {
      const answer = await query(text, values);
      session.emit('end');
      return answer;
    };
    await expect(hold(session).promise).rejects.toMatchObject({ code: DatabaseLockErrorCode.Lost });
  });
});

describe('on a real Postgres', () => {
  // One database for every case: starting one each time outlasted the test timeout in a full run.
  let database: PGlite;
  beforeAll(async () => {
    database = await PGlite.create();
  }, PGLITE_START_MS);
  afterAll(() => database.close());

  // 'demo' and 'app' hash to numbers of either sign.
  it.each(['demo', 'app', 'ai-router', 4711n, -1n, 2n ** 40n])('finds who holds %s', async (key) => {
    const session = new FakeSession();
    session.query = async (text, values) => {
      const { rows } = await database.query<Record<string, unknown>>(text, values);
      // One connection can take its own lock again, so the answer for another is made up.
      return { rows: text.includes('pg_try') ? [{ locked: rows[0]?.locked !== true }] : rows };
    };
    await expect(hold(session, { key, waitMs: 0 }).promise).rejects.toThrow(/Postgres process \d+/);
  });
});
