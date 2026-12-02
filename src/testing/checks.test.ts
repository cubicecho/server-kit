import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { afterAll, describe, expect, vi } from 'vitest';
import { id } from '../columns/index.ts';
import { TESTED_POSTGRES_MAJOR } from '../consts.ts';
import { checkPostgresVersion, checkSchemaConventions } from './index.ts';

// Each check registers tests, so calling it here is the test: what keeps to the rules has to pass them.

const users = pgTable('users', { id: id() });
const groups = pgTable('groups', { id: id() });
const memberships = pgTable(
  'memberships',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] }), index('memberships_user').on(table.userId)],
);
/** Rows a trigger writes, which the id rule does not cover. */
const totals = pgTable('totals', { userId: uuid('user_id').primaryKey() });

describe('checkSchemaConventions', () => {
  checkSchemaConventions({ users, groups, memberships, totals }, { derived: { totals: 'A trigger writes it.' } });
});

/**
 * A repository whose compose files and CI all run the major the kit is tested on.
 *
 * @returns Its root, a temporary directory.
 */
function repoOnTestedMajor(): string {
  const root = mkdtempSync(join(tmpdir(), 'server-kit-checks-'));
  const image = `postgres:${TESTED_POSTGRES_MAJOR}-alpine`;
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  for (const file of ['docker-compose.yml', 'docker-compose.dev.yml']) {
    writeFileSync(join(root, file), `services:\n  db:\n    image: ${image}\n`);
  }
  writeFileSync(join(root, '.github/workflows/ci.yml'), `    services:\n      db:\n        image: ${image}\n`);
  return root;
}

describe('checkPostgresVersion', () => {
  const root = repoOnTestedMajor();
  const log = vi.fn();
  afterAll(() => {
    rmSync(root, { recursive: true });
    // PGlite runs the tested major, so there was nothing to warn of.
    expect(log).not.toHaveBeenCalled();
  });
  checkPostgresVersion({ root }, log);
});
