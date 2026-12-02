import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIN_POSTGRES_MAJOR, TESTED_POSTGRES_MAJOR } from '../consts.ts';

const WORKFLOWS = '.github/workflows';
/** A Postgres image and its major: `postgres:18-alpine`, `pgvector/pgvector:pg18`. */
const POSTGRES_IMAGE = /^\s*image:\s*["']?(?:postgres:|pgvector\/pgvector:pg)(\d+)/gm;

/** Where a repo says which Postgres it runs. */
export interface PostgresFiles {
  /** The repository's root. */
  root: string;
  /**
   * The compose file that is deployed.
   *
   * @defaultValue `docker-compose.yml`
   */
  deployed?: string;
  /**
   * The compose file development runs.
   *
   * @defaultValue `docker-compose.dev.yml`
   */
  development?: string;
  /**
   * The newest major the app is tested on, as passed to `prepareDatabase`.
   *
   * @defaultValue `TESTED_POSTGRES_MAJOR`
   */
  testedMajor?: number;
}

/** What a comparison found. */
export interface PostgresFindings {
  /** What has to be fixed. */
  problems: string[];
  /** What is allowed, and worth knowing. */
  warnings: string[];
}

/**
 * Compares the Postgres majors a repo names with each other and with the one its tests run on.
 *
 * @param files - Where the repo names them.
 * @param tested - The major the tests run on.
 * @returns What disagrees.
 */
export function postgresProblems(
  {
    root,
    deployed = 'docker-compose.yml',
    development = 'docker-compose.dev.yml',
    testedMajor = TESTED_POSTGRES_MAJOR,
  }: PostgresFiles,
  tested: number,
): PostgresFindings {
  const deployedMajors = postgresMajors(join(root, deployed));
  const major = deployedMajors.at(0);
  if (major === undefined) {
    return { problems: [`${deployed} names no Postgres image`], warnings: [] };
  }
  const workflows = readdirSync(join(root, WORKFLOWS)).map((file) => join(root, WORKFLOWS, file));
  const problems = [
    ...(major < MIN_POSTGRES_MAJOR ? [`${deployed} runs ${major}, and ${MIN_POSTGRES_MAJOR} is the minimum`] : []),
    ...(major === testedMajor ? [] : [`${deployed} runs ${major}, and boot says ${testedMajor} is tested`]),
    ...disagreement(deployed, deployedMajors, major),
    ...disagreement(development, postgresMajors(join(root, development)), major),
    ...disagreement('CI', workflows.flatMap(postgresMajors), major),
    ...(tested < major ? [`the tests run on ${tested}, older than the ${major} that is deployed`] : []),
  ];
  const isAhead = tested > major;
  const warnings = isAhead
    ? [`the tests run on Postgres ${tested}, and ${major} is deployed: a newer feature passes here and fails there`]
    : [];
  return { problems, warnings };
}

/**
 * Finds the Postgres majors a file's images name.
 *
 * @param file - The file.
 * @returns One major per image.
 */
function postgresMajors(file: string): number[] {
  return [...readFileSync(file, 'utf8').matchAll(POSTGRES_IMAGE)].map(([, major]) => Number(major));
}

/**
 * Compares one place with what is deployed.
 *
 * @param where - What to call the place.
 * @param majors - The majors it names.
 * @param deployed - The major that is deployed.
 * @returns What is wrong: no Postgres there, or another major.
 */
function disagreement(where: string, majors: number[], deployed: number): string[] {
  if (majors.length === 0) {
    return [`${where} runs no Postgres`];
  }
  const others = [...new Set(majors)].filter((major) => major !== deployed);
  return others.map((major) => `${where} runs ${major}, and ${deployed} is deployed`);
}
