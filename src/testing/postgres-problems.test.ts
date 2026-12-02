import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { postgresProblems } from './postgres-problems.ts';

const roots: string[] = [];

/**
 * A repository whose three files name the given images, removed after each test.
 *
 * @param deployed - The image the deployed compose file runs.
 * @param [development] - The image the development compose file runs.
 * @param [ci] - The image CI runs.
 * @returns Its root.
 */
function repo(deployed: string, development = deployed, ci = deployed): string {
  const root = mkdtempSync(join(tmpdir(), 'server-kit-'));
  roots.push(root);
  mkdirSync(join(root, '.github/workflows'), { recursive: true });
  writeFileSync(join(root, 'docker-compose.yml'), `services:\n  db:\n    image: ${deployed}\n`);
  writeFileSync(join(root, 'docker-compose.dev.yml'), `services:\n  db:\n    image: ${development}\n`);
  writeFileSync(join(root, '.github/workflows/ci.yml'), `        image: ${ci}\n`);
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true });
  }
});

describe('postgresProblems', () => {
  it.each(['postgres:18-alpine', 'pgvector/pgvector:pg18', '"postgres:18"'])(
    'finds nothing when all run %s',
    (image) => {
      expect(postgresProblems({ root: repo(image) }, 18)).toEqual({ problems: [], warnings: [] });
    },
  );

  it('finds a major that is too old', () => {
    const { problems } = postgresProblems({ root: repo('postgres:17'), testedMajor: 17 }, 17);
    expect(problems).toEqual(['docker-compose.yml runs 17, and 18 is the minimum']);
  });

  it('finds development or CI on another major, or CI with none', () => {
    const { problems } = postgresProblems({ root: repo('postgres:18', 'postgres:17', 'node:26') }, 18);
    expect(problems).toEqual(['docker-compose.dev.yml runs 17, and 18 is deployed', 'CI runs no Postgres']);
  });

  it('lets the tests run ahead with a warning, and never behind', () => {
    const root = repo('postgres:18');
    expect(postgresProblems({ root }, 19)).toMatchObject({ problems: [], warnings: [expect.stringContaining('19')] });
    expect(postgresProblems({ root }, 17).problems).toEqual([
      'the tests run on 17, older than the 18 that is deployed',
    ]);
  });

  it('finds a deployed major boot does not know', () => {
    const { problems } = postgresProblems({ root: repo('postgres:19') }, 19);
    expect(problems).toEqual(['docker-compose.yml runs 19, and boot says 18 is tested']);
    expect(postgresProblems({ root: repo('postgres:19'), testedMajor: 19 }, 19).problems).toEqual([]);
  });
});
