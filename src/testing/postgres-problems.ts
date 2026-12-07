import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIN_POSTGRES_MAJOR, TESTED_POSTGRES_MAJOR } from '../consts.ts';

const WORKFLOWS = '.github/workflows';
/** The files in the workflows folder GitHub reads. */
const WORKFLOW_FILE = /\.ya?ml$/;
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
   * The compose file development runs, or `false` for a service that has none.
   *
   * @defaultValue `docker-compose.dev.yml`
   */
  development?: string | false;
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
  const deployedPath = join(root, deployed);
  if (existsSync(deployedPath) === false) {
    return { problems: [`${deployed} is missing: name the deployed compose file with \`deployed\``], warnings: [] };
  }
  const deployedMajors = postgresMajors(deployedPath);
  const major = deployedMajors.at(0);
  if (major === undefined) {
    return { problems: [`${deployed} names no Postgres image`], warnings: [] };
  }
  const developmentProblems = development === false ? [] : developmentDisagreement(root, development, major);
  const problems = [
    ...(major < MIN_POSTGRES_MAJOR ? [`${deployed} runs ${major}, and ${MIN_POSTGRES_MAJOR} is the minimum`] : []),
    ...(major === testedMajor ? [] : [`${deployed} runs ${major}, and boot says ${testedMajor} is tested`]),
    ...disagreement(deployed, deployedMajors, major),
    ...developmentProblems,
    ...disagreement('CI', workflowFiles(root).flatMap(postgresMajors), major),
    ...(tested < major ? [`the tests run on ${tested}, older than the ${major} that is deployed`] : []),
  ];
  const isAhead = tested > major;
  const warnings = isAhead
    ? [`the tests run on Postgres ${tested}, and ${major} is deployed: a newer feature passes here and fails there`]
    : [];
  return { problems, warnings };
}

/**
 * Compares the development compose file with what is deployed.
 *
 * @param root - The repository's root.
 * @param development - The file, under the root.
 * @param deployed - The major that is deployed.
 * @returns What is wrong: the file missing, no Postgres in it, or another major.
 */
function developmentDisagreement(root: string, development: string, deployed: number): string[] {
  const path = join(root, development);
  if (existsSync(path) === false) {
    return [
      `${development} is missing: name the development compose file with \`development\`, or pass \`development: false\``,
    ];
  }
  return disagreement(development, postgresMajors(path), deployed);
}

/**
 * Lists the workflow files GitHub would run.
 *
 * @param root - The repository's root.
 * @returns The path of each YAML file directly in the workflows folder; none when there is no such folder.
 */
function workflowFiles(root: string): string[] {
  const folder = join(root, WORKFLOWS);
  if (existsSync(folder) === false) {
    return [];
  }
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && WORKFLOW_FILE.test(entry.name))
    .map((entry) => join(folder, entry.name));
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
