import { describe, expect, it } from 'vitest';
import { consoleLogger, type Logger } from '../log/logger.ts';
import type { McpSettings } from '../mcp/defaults.ts';
import { type ListedTool, mcpProblems } from './mcp-problems.ts';
import { type PostgresFiles, postgresProblems } from './postgres-problems.ts';
import { type SchemaExceptions, schemaProblems } from './schema-problems.ts';

/** How long the version check may take, PGlite's start included, while the app's other test files run. */
const POSTGRES_CHECK_MS = 30_000;

export {
  bothEras,
  type Client,
  type ConnectOptions,
  connectLatest,
  connectModern,
  type FetchTarget,
  type McpEras,
} from './mcp-eras.ts';
export { type ListedTool, mcpProblems } from './mcp-problems.ts';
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
 * @param [log] - Warned of what is worth a look but does not fail the test, such as PGlite ahead of the servers.
 */
export function checkPostgresVersion(files: PostgresFiles, log: Logger = consoleLogger): void {
  it(
    'runs one Postgres major everywhere',
    async () => {
      const { problems, warnings } = postgresProblems(files, await pgliteMajor());
      for (const warning of warnings) {
        log.warn(`[db] ${warning}`);
      }
      expect(problems).toEqual([]);
    },
    POSTGRES_CHECK_MS,
  );
}

/**
 * Registers the test that an MCP listing fits the size budgets.
 *
 * @param listTools - Lists every tool the server offers, through a real client.
 * @param [overrides] - Budgets that replace the defaults.
 */
export function checkMcpBudget(
  listTools: () => Promise<readonly ListedTool[]>,
  overrides: Partial<Pick<McpSettings, 'maxToolSchemaChars' | 'maxToolListChars'>> = {},
): void {
  it('lists MCP tools within the size budgets', async () => {
    expect(mcpProblems(await listTools(), overrides)).toEqual([]);
  });
}

/**
 * Asks the tests' Postgres for its major. PGlite is loaded here, not with the entry, so an app that uses only the
 * other checks need not install it.
 *
 * @returns PGlite's major.
 */
async function pgliteMajor(): Promise<number> {
  const { PGlite } = await import('@electric-sql/pglite');
  const client = new PGlite('memory://');
  const { rows } = await client.query<{ server_version: string }>('show server_version');
  await client.close();
  return Number.parseInt(rows.at(0)?.server_version ?? '', 10);
}
