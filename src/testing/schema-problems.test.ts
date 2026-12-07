import { sql } from 'drizzle-orm';
import { index, pgSchema, pgTable, primaryKey, serial, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { id } from '../columns/index.ts';
import { schemaProblems } from './schema-problems.ts';

const users = pgTable('users', { id: id() });
const userId = () =>
  uuid('user_id')
    .notNull()
    .references(() => users.id);
const of = (schema: Record<string, unknown>, name: string) => schemaProblems(schema).tables.get(name);

describe('schemaProblems', () => {
  it('finds nothing in a table that keeps to the rules, and ignores what is not a table', () => {
    const posts = pgTable('posts', { id: id(), userId: userId() }, (table) => [index('i').on(table.userId)]);
    const { tables } = schemaProblems({ users, posts, helper: () => {}, LIMIT: 3 });
    expect([...tables]).toEqual([
      ['users', []],
      ['posts', []],
    ]);
  });

  it.each([
    ['a v4 default', uuid('id').primaryKey().defaultRandom(), 'defaults to gen_random_uuid()'],
    ['a text id', text('id').primaryKey(), 'its id is text'],
    ['a serial id', serial('id').primaryKey(), 'its id is serial'],
    ['an id that is not the key', uuid('id').default(sql`uuidv7()`), 'not the primary key'],
  ])('finds %s', (_name, column, problem) => {
    expect(of({ t: pgTable('t', { id: column }) }, 't')?.join()).toContain(problem);
  });

  it('finds an entity keyed by its parent', () => {
    const options = pgTable('options', {
      userId: uuid('user_id')
        .primaryKey()
        .references(() => users.id),
    });
    expect(of({ users, options }, 'options')).toEqual(['has no id column']);
  });

  it('lets a join table go without an id, and only a join table', () => {
    const links = (second: ReturnType<typeof text> | ReturnType<typeof userId>) =>
      pgTable('links', { userId: userId(), second }, (table) => [
        primaryKey({ columns: [table.userId, table.second] }),
        index('i').on(table.second),
      ]);
    const other = uuid('other_id')
      .notNull()
      .references(() => users.id);
    expect(of({ users, links: links(other as ReturnType<typeof userId>) }, 'links')).toEqual([]);
    expect(of({ users, links: links(text('second')) }, 'links')).toEqual(['has no id column']);
  });

  it('finds a timestamp with no time zone', () => {
    const logs = pgTable('logs', { id: id(), at: timestamp('at'), ok: timestamp('ok', { withTimezone: true }) });
    expect(of({ logs }, 'logs')).toEqual(['at has no time zone']);
  });

  it('finds a foreign key with no index, and does not count a partial one', () => {
    const bare = pgTable('bare', { id: id(), userId: userId() });
    const partial = pgTable('partial', { id: id(), userId: userId() }, (table) => [
      index('p').on(table.userId).where(sql`true`),
    ]);
    const expected = ['user_id is a foreign key with no index'];
    expect(of({ users, bare }, 'bare')).toEqual(expected);
    expect(of({ users, partial }, 'partial')).toEqual(expected);
  });

  it('excuses derived and legacy tables, and reports an exception nothing needs', () => {
    const changeLog = pgTable('change_log', { entity: text('entity').primaryKey() });
    const old = pgTable('old', { id: text('id').primaryKey() });
    const good = schemaProblems(
      { users, changeLog, old },
      { derived: { change_log: 'Triggers write it.' }, legacyIds: { old: 'From before.' } },
    );
    expect([...good.tables.values()].flat()).toEqual([]);
    expect(good.exceptions).toEqual([]);

    const posts = pgTable('posts', { id: id(), userId: userId() });
    const { exceptions } = schemaProblems(
      { users, posts },
      { derived: { gone: 'x', users: 'x' }, legacyIds: { posts: 'x' } },
    );
    expect(exceptions).toEqual([
      'gone is listed as derived and does not exist',
      'users is listed as derived and has an id',
      'users is listed as derived and is referenced',
      'posts is listed with a legacy id and has a UUIDv7 one',
    ]);
  });

  it('keys a table outside the default schema by its schema and name, so one name in two schemas is two tables', () => {
    const legacy = pgSchema('legacy');
    const legacyUsers = legacy.table('users', { id: serial('id').primaryKey() });
    const { tables } = schemaProblems({ users, legacyUsers });
    expect([...tables.keys()]).toEqual(['users', 'legacy.users']);
    expect(tables.get('users')).toEqual([]);
    expect(tables.get('legacy.users')?.join()).toContain('its id is serial');
  });

  it('names an exception outside the default schema by its schema and name', () => {
    const legacy = pgSchema('legacy');
    const legacyUsers = legacy.table('users', { id: text('id').primaryKey() });
    const legacyLog = legacy.table('log', { entity: text('entity').primaryKey() });
    const excused = schemaProblems(
      { users, legacyUsers, legacyLog },
      { derived: { 'legacy.log': 'Triggers write it.' }, legacyIds: { 'legacy.users': 'From before.' } },
    );
    expect([...excused.tables.values()].flat()).toEqual([]);
    expect(excused.exceptions).toEqual([]);
    const bare = schemaProblems({ users, legacyUsers }, { legacyIds: { users: 'From before.' } });
    expect(bare.tables.get('legacy.users')?.join()).toContain('its id is text');
    expect(bare.exceptions).toEqual(['users is listed with a legacy id and has a UUIDv7 one']);
  });

  it('finds a derived table referenced from another schema', () => {
    const audit = pgSchema('audit');
    const trail = audit.table('trail', { entity: text('entity').primaryKey() });
    const notes = pgTable('notes', { id: id(), entity: text('entity').references(() => trail.entity) }, (table) => [
      index('n').on(table.entity),
    ]);
    const { exceptions } = schemaProblems({ trail, notes }, { derived: { 'audit.trail': 'x' } });
    expect(exceptions).toEqual(['audit.trail is listed as derived and is referenced']);
  });
});
