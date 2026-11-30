import { PGlite } from '@electric-sql/pglite';
import { pushSchema } from 'drizzle-kit/api-postgres';
import { integer, pgTable } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { schemaProblems } from '../testing/schema-problems.ts';
import { id, singleton, singletonRules, timestamps } from './index.ts';

const settings = pgTable(
  'settings',
  { id: id(), singleton: singleton(), runLimit: integer('run_limit').notNull().default(2), ...timestamps() },
  (table) => singletonRules('settings', table.singleton),
);
const notes = pgTable('notes', { id: id(), ...timestamps() });

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/;

describe('columns', () => {
  const db = drizzle({ client: new PGlite('memory://') });

  beforeAll(async () => {
    const { sqlStatements } = await pushSchema({ settings, notes }, db as never);
    for (const statement of sqlStatements) {
      await db.$client.exec(statement);
    }
  });

  it('keep to the conventions', () => {
    const { tables } = schemaProblems({ settings, notes });
    expect([...tables.values()].flat()).toEqual([]);
  });

  it('give a row a UUIDv7 id and its moments', async () => {
    const [note] = await db.insert(notes).values({}).returning();
    expect(note?.id).toMatch(UUID_V7);
    expect(note?.createdAt).toBeInstanceOf(Date);
  });

  it('keep a singleton to one row, which an upsert changes', async () => {
    const [first] = await db.insert(settings).values({}).returning();
    expect(first?.id).toMatch(UUID_V7);
    await expect(db.insert(settings).values({})).rejects.toThrow();
    await expect(db.insert(settings).values({ singleton: false })).rejects.toThrow();
    const [changed] = await db
      .insert(settings)
      .values({ runLimit: 5 })
      .onConflictDoUpdate({ target: settings.singleton, set: { runLimit: 5 } })
      .returning();
    expect(changed).toMatchObject({ id: first?.id, runLimit: 5 });
  });
});
