import { setTimeout as sleep } from 'node:timers/promises';
import { MS_PER_SECOND } from '../consts.ts';
import { consoleLogger, type Logger } from '../log/logger.ts';
import { serializeError } from '../log/serialize.ts';
import { withDefaults } from '../settings.ts';
import { LOCK_DEFAULTS, type LockSettings } from './defaults.ts';
import { DatabaseLockError, DatabaseLockErrorCode } from './errors.ts';

/**
 * What a refusal says to do when the app gives no `advice`. A process that died without closing its connection holds
 * the lock until Postgres notices, so waiting is part of the answer.
 */
export const DEFAULT_LOCK_ADVICE =
  "Stop the other one and start this one again. If none is running, Postgres still holds a dropped connection's lock: wait a minute, or end that backend with pg_terminate_backend.";

/** The connection that holds the lock: a `pg.Client` of its own, not yet open, and never one from a pool. */
export interface LockSession {
  connect: () => Promise<unknown>;
  query: (text: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  end: () => Promise<void>;
}

/** Lets the lock go. Safe to call twice. */
export type ReleaseLock = () => Promise<void>;

/** How the lock is taken. */
export interface LockOptions extends Partial<LockSettings> {
  /** What the app is called, for the messages. */
  app: string;
  /** What the lock is on: a name, which Postgres hashes, or a number of the app's own. The same in every version. */
  key: string | bigint;
  /**
   * Called once if the connection drops while the lock is held. From then on another process may take it, so the app
   * has to stop without writing anything more. What it throws is logged as an `error`, since it runs inside the
   * connection's event listener.
   */
  onLost: (error: DatabaseLockError) => void;
  /**
   * What to do about a lock that another process holds, added to the refusal. `''` adds nothing.
   *
   * @defaultValue `DEFAULT_LOCK_ADVICE`
   */
  advice?: string;
  /**
   * Warned once, when the first try finds the lock held, and told what `onLost` threw.
   *
   * @defaultValue `consoleLogger`
   */
  log?: Logger;
}

/**
 * Writes the key as Postgres takes it.
 *
 * @param key - The key.
 * @returns The expression, whose `$1` is `value`.
 */
function keyParameter(key: string | bigint): { expression: string; value: string } {
  return typeof key === 'bigint'
    ? { expression: '$1::bigint', value: String(key) }
    : { expression: 'hashtext($1)::bigint', value: key };
}

/**
 * Says who holds the lock. Best effort: the holder may let go in between, and a role without `pg_read_all_stats` sees
 * no other role's address.
 *
 * @param session - The lock's connection.
 * @param key - The key, as `keyParameter` writes it.
 * @returns The holder's Postgres process and the address it connects from.
 *
 * @remarks
 * Postgres files a bigint key as its high 32 bits in `classid`, its low 32 bits in `objid` and 1 in `objsubid`.
 */
async function describeHolder(session: LockSession, key: ReturnType<typeof keyParameter>): Promise<string> {
  const findHolder = `select l.pid, host(a.client_addr) as address
    from pg_locks l left join pg_stat_activity a on a.pid = l.pid
    where l.locktype = 'advisory' and l.granted and l.objsubid = 1
      and l.database = (select oid from pg_database where datname = current_database())
      and l.classid = ((${key.expression} >> 32) & 4294967295)::oid
      and l.objid = (${key.expression} & 4294967295)::oid`;
  try {
    const { rows } = await session.query(findHolder, [key.value]);
    const [row] = rows;
    if (row === undefined) {
      return 'it has just let go';
    }
    const from = typeof row.address === 'string' ? `from ${row.address}` : 'on a local socket';
    return `Postgres process ${String(row.pid)}, connected ${from}`;
  } catch {
    return 'its holder could not be read';
  }
}

/**
 * Makes this process the only one that uses a database, with an advisory lock on a connection of its own. Nothing else
 * runs on that connection, so a pool's connections come and go without letting the lock go.
 *
 * @param session - A connection not yet open.
 * @param options - What to lock, and what to do when the lock is lost.
 * @returns What ends the connection, letting the lock go.
 * @throws {@link DatabaseLockError} `DATABASE_IN_USE` when another process keeps the lock, or `DATABASE_LOCK_LOST` when
 * the connection drops as it is taken. The driver's own error when the connection fails. It is closed either way.
 */
export async function holdPostgresLock(session: LockSession, options: LockOptions): Promise<ReleaseLock> {
  const { app, onLost, advice = DEFAULT_LOCK_ADVICE, log = consoleLogger } = options;
  const { waitMs, retryDelayMs } = withDefaults(LOCK_DEFAULTS, {
    waitMs: options.waitMs,
    retryDelayMs: options.retryDelayMs,
  });
  const key = keyParameter(options.key);
  let isHeld = false;
  let isReleasing = false;
  let dropped: string | null = null;

  const lost = (reason: string): DatabaseLockError =>
    new DatabaseLockError(
      DatabaseLockErrorCode.Lost,
      `The database lock was lost (its connection dropped: ${reason}), so another ${app} could now use this database. Stopping rather than go on without it; starting again takes the lock again.`,
    );
  const drop = (reason: string): void => {
    const isNews = dropped === null && isReleasing === false;
    if (isNews === false) {
      return;
    }
    dropped = reason;
    if (isHeld === false) {
      return;
    }
    // This runs inside the connection's listener, where a throw would be an uncaught exception.
    try {
      onLost(lost(reason));
    } catch (error) {
      log.error('[db] onLost threw while handling the lost database lock', { error: serializeError(error) });
    }
  };
  // Before the lock is held, a failing query rejects on its own; this listener also stops an unhandled 'error'.
  session.on('error', (error) => drop(error.message));
  session.on('end', () => drop('the connection ended'));

  const release: ReleaseLock = async () => {
    if (isReleasing) {
      return;
    }
    isReleasing = true;
    await session.end();
  };

  const takeLock = async (): Promise<void> => {
    const deadline = Date.now() + waitMs;
    for (let tries = 1; ; tries += 1) {
      const { rows } = await session.query(`select pg_try_advisory_lock(${key.expression}) as locked`, [key.value]);
      if (rows[0]?.locked === true) {
        return;
      }
      const holder = await describeHolder(session, key);
      const isOutOfTime = Date.now() + retryDelayMs > deadline;
      if (isOutOfTime) {
        const refusal = `Another ${app} is already using this database (${holder}), and only one may.`;
        throw new DatabaseLockError(DatabaseLockErrorCode.InUse, advice === '' ? refusal : `${refusal} ${advice}`);
      }
      if (tries === 1) {
        log.warn(`[db] the database is in use (${holder}); waiting up to ${waitMs / MS_PER_SECOND} s for it to stop`, {
          holder,
          waitMs,
        });
      }
      await sleep(retryDelayMs);
    }
  };

  try {
    await session.connect();
    await takeLock();
    if (dropped !== null) {
      throw lost(dropped);
    }
  } catch (error) {
    await release().catch(() => {});
    throw error;
  }
  isHeld = true;
  return release;
}
