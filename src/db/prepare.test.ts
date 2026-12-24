import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { recordingLogger } from '../log/recorder.fixture.ts';
import { appDatabase, createDatabase, openAdmin } from './create.ts';
import { IS_DRIVER_3 } from './driver.fixture.ts';
import { coded, hangUps } from './errors.fixture.ts';
import { DatabaseBootError } from './errors.ts';
import { prepareDatabase } from './prepare.ts';
import { requirePostgres } from './version.ts';

const FAST = { firstRetryDelayMs: 1, maxRetryDelayMs: 2, connectTimeoutMs: 50 };
const URL = 'postgres://app:secret@db.lan:5438/app?sslmode=disable';
/** Real servers, when there are any: CI has both. */
const SERVER = process.env.TEST_POSTGRES_URL ?? '';
const OLD_SERVER = process.env.TEST_OLD_POSTGRES_URL ?? '';
/** How long PGlite may take to start while every other test file runs. */
const PGLITE_START_MS = 30_000;

/**
 * A maintenance connection that answers, or fails with `failure`.
 *
 * @param [failure] - What every statement but the version query throws.
 * @param [version] - The server version it reports.
 * @returns The client and the function that opens it.
 */
function admin(failure?: unknown, version = 180_000) {
  const client = {
    unsafe: vi.fn(async (query: string) => {
      if (query.includes('server_version')) {
        return [{ number: version, name: String(version) }];
      }
      if (failure !== undefined) {
        throw failure;
      }
      return [];
    }),
    end: vi.fn(async () => {}),
  };
  return { client, open: vi.fn((_url: string, _database: string) => client) };
}

/** A version check that lets any server through. */
const anyServer = async () => {};

/**
 * A database that answers as the given server version, in the shape of one driver.
 *
 * @param number - The version, as `server_version_num`.
 * @param [shape] - Whether rows come wrapped, the extensions it has, and the failures it throws first.
 * @param [shape.wrapped] - Whether rows come as `{ rows }`, as pg's driver gives them.
 * @param [shape.extensions] - The extensions it has.
 * @param [shape.failures] - What it throws, in turn, before it answers.
 * @returns The database.
 */
function server(number: number, { wrapped = false, extensions = [] as string[], failures = [] as unknown[] } = {}) {
  const execute = vi.fn(async () => {
    const failure = failures.shift();
    if (failure !== undefined) {
      throw failure;
    }
    const isVersion = execute.mock.calls.length > 0 && extensions.length === 0;
    const rows = isVersion ? [{ number, name: String(number) }] : extensions.map((name) => ({ name, number }));
    return wrapped ? { rows } : rows;
  });
  return { execute };
}

describe('appDatabase', () => {
  it('names the database the installed driver connects to', () => {
    expect(appDatabase(URL)).toBe('app');
    expect(appDatabase('postgres://u@h/my%20app')).toBe(IS_DRIVER_3 ? 'my%20app' : 'my app');
    expect(appDatabase('postgres://u@h/bad%zz')).toBe('bad%zz');
  });

  it('reads a connection string the driver takes and a URL does not', () => {
    expect(appDatabase('postgres://u:secret@h1:5432,h2:5433/app')).toBe('app');
  });

  it('refuses a URL that names no database, and says how to name one', () => {
    expect(() => appDatabase('postgres://app@h')).toThrow(/Add its name as the path/);
  });

  it('refuses a string the driver cannot read without repeating it, since it holds the password', () => {
    const unreadable = 'postgres://app:hunter2@db.lan/app?target_session_attrs=hunter2';
    let thrown: unknown;
    try {
      appDatabase(unreadable);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DatabaseBootError);
    expect(JSON.stringify(thrown)).not.toContain('hunter2');
    expect(String(thrown)).not.toContain('hunter2');
    expect((thrown as Error).cause).toBeUndefined();
  });
});

describe('openAdmin', () => {
  it('connects to the maintenance database on the same hosts, without rewriting the URL', async () => {
    const client = openAdmin(false)('postgres://u:secret@h1:5432,h2:5433/app', 'postgres') as unknown as postgres.Sql;
    try {
      expect(client.options).toMatchObject({ database: 'postgres', host: ['h1', 'h2'], port: [5432, 5433] });
    } finally {
      await client.end();
    }
  });
});

describe('createDatabase', () => {
  it('creates the database through the maintenance one, and closes the connection', async () => {
    const { client, open } = admin();
    await expect(createDatabase('postgres://u@h/My"DB', open, anyServer)).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith('postgres://u@h/My"DB', 'postgres');
    expect(client.unsafe).toHaveBeenCalledWith(IS_DRIVER_3 ? 'create database "My%22DB"' : 'create database "My""DB"');
    expect(client.end).toHaveBeenCalled();
  });

  it('creates it on a server named in a way a URL cannot read', async () => {
    const { client, open } = admin();
    await expect(createDatabase('postgres://u:secret@h1:5432,h2:5433/app', open, anyServer)).resolves.toBe(true);
    expect(client.unsafe).toHaveBeenCalledWith('create database "app"');
  });

  it('counts another instance creating it first as done', async () => {
    const { client, open } = admin(coded('42P04'));
    await expect(createDatabase(URL, open, anyServer)).resolves.toBe(false);
    expect(client.end).toHaveBeenCalled();
  });

  it('explains a role that may not create databases', async () => {
    const { open } = admin(coded('42501'));
    await expect(createDatabase(URL, open, anyServer)).rejects.toThrow(/grant the role CREATEDB/);
  });
});

describe('requirePostgres', () => {
  it.each([false, true])('refuses a server that is too old (rows wrapped: %s)', async (wrapped) => {
    await expect(requirePostgres(server(170_011, { wrapped }))).rejects.toThrow(/too old: 18 or later/);
  });

  it.each([
    ['no row', async () => []],
    ['a row it cannot read', async () => [{ number: 'eighteen' }]],
  ])('refuses a server whose version is %s, rather than letting it through', async (_name, execute) => {
    await expect(requirePostgres({ execute })).rejects.toThrow(/Could not read the Postgres server version/);
  });

  it('warns on a server newer than the app is tested on', async () => {
    const log = recordingLogger();
    await requirePostgres(server(190_000), {}, log);
    expect(log.lines).toEqual([
      {
        level: 'warn',
        message: expect.stringContaining('newer than 18'),
        fields: { version: expect.any(String), testedMajor: 18 },
      },
    ]);
    log.lines.length = 0;
    await requirePostgres(server(190_000), { testedMajor: 19 }, log);
    expect(log.lines).toEqual([]);
  });

  describe('on PGlite', () => {
    // Started before the test, since starting it outlasted the test timeout in a full run.
    let client: PGlite;
    beforeAll(async () => {
      client = await PGlite.create('memory://');
    }, PGLITE_START_MS);
    afterAll(() => client.close());

    it('refuses a server without an extension, and names it', async () => {
      const db = drizzlePglite({ client });
      await requirePostgres(db, { extensions: ['plpgsql'] });
      await expect(requirePostgres(db, { extensions: ['plpgsql', 'vector'] })).rejects.toThrow(/no vector extension/);
    });
  });
});

describe('prepareDatabase', () => {
  it('creates a missing database, says so, then goes on', async () => {
    const db = server(180_000, { failures: [new Error('Failed query', { cause: coded('3D000') })] });
    const { client, open } = admin();
    const log = recordingLogger();
    await prepareDatabase(db, { url: URL, isProduction: false, ...FAST, log, open });
    expect(client.unsafe).toHaveBeenCalledWith('create database "app"');
    expect(log.lines).toContainEqual({
      level: 'info',
      message: '[db] created database "app"',
      fields: { database: 'app' },
    });
  });

  it('creates nothing on a server that is too old', async () => {
    const db = server(170_000, { failures: [coded('3D000')] });
    const { client, open } = admin(undefined, 170_000);
    const attempt = prepareDatabase(db, { url: URL, isProduction: false, ...FAST, log: recordingLogger(), open });
    await expect(attempt).rejects.toThrow(/too old/);
    expect(client.unsafe).not.toHaveBeenCalledWith(expect.stringContaining('create database'));
    expect(client.end).toHaveBeenCalled();
  });

  it('says where it looked when nothing answers, and never the password', async () => {
    const refused = () => coded('ECONNREFUSED');
    const db = server(180_000, { failures: Array.from({ length: 1000 }, refused) });
    const attempt = prepareDatabase(db, { url: URL, isProduction: false, ...FAST, log: recordingLogger() });
    await expect(attempt).rejects.toThrow(DatabaseBootError);
    await expect(attempt).rejects.toThrow(/db\.lan:5438 \(ECONNREFUSED\)/);
    await expect(attempt).rejects.not.toThrow(/secret/);
  });

  it.each(hangUps)('waits out a server that hangs up on $driver', async ({ error }) => {
    const db = server(180_000, { failures: [error, error] });

    await prepareDatabase(db, { url: URL, isProduction: false, ...FAST, log: recordingLogger() });

    // Two hang-ups, the answer, then the version.
    expect(db.execute).toHaveBeenCalledTimes(4);
  });

  it.each(hangUps)('says it cannot reach a server that only hangs up on $driver', async ({ error, reason }) => {
    const db = server(180_000, { failures: Array.from({ length: 1000 }, () => error) });

    const attempt = prepareDatabase(db, { url: URL, isProduction: false, ...FAST, log: recordingLogger() });

    await expect(attempt).rejects.toThrow(DatabaseBootError);
    await expect(attempt).rejects.toThrow(`Cannot reach Postgres at db.lan:5438 (${reason})`);
    await expect(attempt).rejects.toMatchObject({ cause: error });
    await expect(attempt).rejects.not.toThrow(/secret/);
  });

  it('names every host it tried, and keeps the cause', async () => {
    const refusal = coded('ECONNREFUSED');
    const db = server(180_000, { failures: Array.from({ length: 1000 }, () => refusal) });
    const url = 'postgres://u:secret@h1:5432,h2:5433/app';
    const attempt = prepareDatabase(db, { url, isProduction: false, ...FAST, log: recordingLogger() });
    await expect(attempt).rejects.toThrow('Cannot reach Postgres at h1:5432, h2:5433 (ECONNREFUSED)');
    await expect(attempt).rejects.toMatchObject({ cause: refusal });
    await expect(attempt).rejects.not.toThrow(/secret/);
  });

  // 3.4 reads neither a host in the query nor a bracketed IPv6 host.
  it.skipIf(IS_DRIVER_3).each([
    ['an IPv6 host', 'postgres://u:secret@[fd00::1]:5438/app', '[fd00::1]:5438'],
    ['a unix socket', 'postgres:///app?host=/var/run/postgresql', '/var/run/postgresql/.s.PGSQL.5432'],
    ["the query's host", 'postgres://u:secret@localhost/app?host=other', 'other:5432'],
  ])('names where the driver connected for %s', async (_name, url, where) => {
    const db = server(180_000, { failures: Array.from({ length: 1000 }, () => coded('ECONNREFUSED')) });
    const attempt = prepareDatabase(db, { url, isProduction: false, ...FAST, log: recordingLogger() });
    await expect(attempt).rejects.toThrow(`Cannot reach Postgres at ${where} (ECONNREFUSED)`);
  });

  it('says it cannot reach the server, not that the URL is wrong, when the driver cannot read it', async () => {
    const refusal = coded('ECONNREFUSED');
    const db = server(180_000, { failures: Array.from({ length: 1000 }, () => refusal) });
    const url = 'postgres://u:secret@db.lan/app?target_session_attrs=secret';
    const attempt = prepareDatabase(db, { url, isProduction: false, ...FAST, log: recordingLogger() });
    await expect(attempt).rejects.toThrow(/^Cannot reach Postgres \(ECONNREFUSED\)/);
    await expect(attempt).rejects.toMatchObject({ cause: refusal });
    await expect(attempt).rejects.not.toThrow(/secret/);
  });

  it('never names a host that is part of the password', async () => {
    // 4 ends the hosts at the first slash, so an unencoded one in the password leaves `u:hun` as the host.
    const db = server(180_000, { failures: Array.from({ length: 1000 }, () => coded('ECONNREFUSED')) });
    const url = 'postgres://u:hun/ter2@db.lan/app';
    const attempt = prepareDatabase(db, { url, isProduction: false, ...FAST, log: recordingLogger() });
    await expect(attempt).rejects.toThrow(DatabaseBootError);
    await expect(attempt).rejects.not.toThrow(/hun/);
  });

  it('leaves the defaults alone for settings passed as undefined', async () => {
    const db = server(180_000, { failures: [coded('ECONNREFUSED')] });
    await prepareDatabase(db, {
      url: URL,
      isProduction: false,
      ...FAST,
      retryBackoffFactor: undefined,
      log: recordingLogger(),
    });
    expect(db.execute).toHaveBeenCalledTimes(3);
  });
});

describe.skipIf(SERVER === '')('on a real server', () => {
  it('creates the database and reports it ready', async () => {
    const url = SERVER.replace(/\/[^/]*$/, `/kit_test_${process.pid}`);
    const client = postgres(url, { max: 1 });
    const db = drizzle({ client });
    const log = recordingLogger();
    try {
      await prepareDatabase(db, { url, isProduction: false, log });
      expect(log.lines).toContainEqual(
        expect.objectContaining({ level: 'info', message: expect.stringContaining('created database') }),
      );
      expect(await db.execute(sql`select uuidv7() as id`)).toHaveLength(1);
      await prepareDatabase(db, { url, isProduction: false, log });
      await expect(
        prepareDatabase(db, { url, isProduction: false, log, extensions: ['no_such_extension'] }),
      ).rejects.toThrow(/no no_such_extension extension/);
    } finally {
      await client.end();
      const cleanup = postgres(SERVER, { max: 1 });
      await cleanup.unsafe(`drop database if exists kit_test_${process.pid}`);
      await cleanup.end();
    }
  });
});

describe.skipIf(OLD_SERVER === '')('on a real server that is too old', () => {
  it('is refused, and nothing is created on it', async () => {
    const url = OLD_SERVER.replace(/\/[^/]*$/, `/kit_test_${process.pid}`);
    const client = postgres(url, { max: 1 });
    const maintenance = postgres(OLD_SERVER, { max: 1 });
    try {
      await expect(
        prepareDatabase(drizzle({ client }), { url, isProduction: false, log: recordingLogger() }),
      ).rejects.toThrow(/too old/);
      const made = await maintenance`select 1 from pg_database where datname = ${`kit_test_${process.pid}`}`;
      expect(made).toHaveLength(0);
    } finally {
      await client.end();
      await maintenance.end();
    }
  });
});
