// Sets the kit's own row in the Versions table of `skill/SKILL.md` to the version being released, so a server reads
// the kit it should take. npm runs it as the `version` script while semantic-release bumps the version, and the
// release commit carries the file. `docs:check` holds the row to the version between releases.
//
// Before 1.0 a minor can break, so the row names the minor (`^0.27`); after it, the major (`^1`).

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL = join(ROOT, 'skill/SKILL.md');
const { name, version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const [major, minor] = version.split('.');
const range = major === '0' ? `^0.${minor}` : `^${major}`;
const row = new RegExp(`^(\\| \`${name.replace('/', '\\/')}\` \\| )[^|]+( \\|)$`, 'm');
const text = readFileSync(SKILL, 'utf8');
if (row.test(text) === false) {
  console.error(`skill/SKILL.md's Versions table has no row for ${name}.`);
  process.exit(1);
}
writeFileSync(SKILL, text.replace(row, `$1${range}$2`));
console.log(`skill/SKILL.md gives ${name} ${range}.`);
