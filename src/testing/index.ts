import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { type PostgresFiles, postgresProblems } from './postgres-problems.ts';
import { type SchemaExceptions, schemaProblems } from './schema-problems.ts';

export { type PostgresFiles, type PostgresFindings, postgresProblems } from './postgres-problems.ts';
export { type SchemaExceptions, schemaProblems } from './schema-problems.ts';

/**
 * Registers the tests that hold a schema to the table conventions: ids, join tables, time zones and foreign-key indexes.
 *
 * @param schema - The module of Drizzle tables.
 * @param [exceptions] - Tables the id rule does not apply to, with the reasons.
 */
export function checkSchemaConventions(schema: Record<string, unknown>, exceptions: SchemaExceptions = {}): void {
  const { tables, exceptions: unneeded } = schemaProblems(schema, exceptions);
  describe('schema conventions', () => {
    it('has tables to check', () => {
      expect(tables.size).toBeGreaterThan(0);
    });
    it.each([...tables])('%s', (_name, problems) => {
      expect(problems).toEqual([]);
    });
    it('needs every exception it lists', () => {
      expect(unneeded).toEqual([]);
    });
  });
}

/**
 * Registers the test that a repo's compose files, CI and tests agree on a Postgres major.
 *
 * @param files - Where the repo names them.
 */
export function checkPostgresVersion(files: PostgresFiles): void {
  it('runs one Postgres major everywhere', async () => {
    const { problems, warnings } = postgresProblems(files, await pgliteMajor());
    for (const warning of warnings) {
      console.warn(`[db] ${warning}`);
    }
    expect(problems).toEqual([]);
  });
}

/**
 * Asks the tests' Postgres for its major.
 *
 * @returns PGlite's major.
 */
async function pgliteMajor(): Promise<number> {
  const client = new PGlite('memory://');
  const { rows } = await client.query<{ server_version: string }>('show server_version');
  await client.close();
  return Number.parseInt(rows.at(0)?.server_version ?? '', 10);
}
