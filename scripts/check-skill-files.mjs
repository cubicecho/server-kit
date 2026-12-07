#!/usr/bin/env node
// The skill in `skill/` is served to agents through skills servers, whose file reads refuse or
// truncate a large file, so an agent that cannot read a file whole greps for the sections it
// expects and never sees the rest. This holds the files to what a reader can take in one read:
//
// 1. No file under `skill/` is over LIMIT_KB, `SKILL.md` included.
// 2. A file over CONTENTS_AFTER lines opens with a contents list linking each of its `##` headings.
// 3. Every relative link between the skill's files, and from the pointer in
//    `.claude/skills/cubicecho-server-kit/SKILL.md`, names a file that exists and a heading that is in it.
// 4. The "Versions" table in `SKILL.md` has a row for every peer in `package.json`, in the same range,
//    and its row for the kit itself admits the kit's own version.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(ROOT, 'skill');
const POINTER = join(ROOT, '.claude/skills/cubicecho-server-kit/SKILL.md');

const BYTES_PER_KB = 1024;
const LIMIT_KB = 25;
const LIMIT = LIMIT_KB * BYTES_PER_KB;
const CONTENTS_AFTER = 300;
/** How far into a file its contents list has to start, in lines. */
const CONTENTS_WITHIN = 12;
const SECTION_LEVEL = 2;
const VERSIONS_HEADING = '## Versions';

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** Each line with whether it is inside a code fence. */
function proseLines(text) {
  let fenced = false;
  return text.split('\n').flatMap((line) => {
    if (/^\s*```/.test(line)) {
      fenced = fenced === false;
      return [];
    }
    return fenced ? [] : [line];
  });
}

/** The headings outside code fences, with GitHub's `-1` suffix on a repeated anchor. */
function headings(text) {
  const seen = new Map();
  return proseLines(text).flatMap((line) => {
    const match = line.match(/^(#{1,6}) (.*)$/);
    if (match === null) {
      return [];
    }
    const base = slug(match[2]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return [{ level: match[1].length, anchor: count === 0 ? base : `${base}-${count}` }];
  });
}

/** Link targets outside code fences and code spans. */
function links(text) {
  return proseLines(text).flatMap((line) => {
    const prose = line.replace(/`[^`]*`/g, '``');
    return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
  });
}

function markdownFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return markdownFiles(path);
    }
    return name.endsWith('.md') ? [path] : [];
  });
}

const problems = [];
const files = markdownFiles(SKILL_DIR);
const anchors = new Map(
  files.map((file) => [file, new Set(headings(readFileSync(file, 'utf8')).map((h) => h.anchor))]),
);

for (const file of files) {
  const text = readFileSync(file, 'utf8');
  const name = relative(ROOT, file);
  const size = Buffer.byteLength(text);
  if (size > LIMIT) {
    problems.push(`${name} is ${Math.round(size / BYTES_PER_KB)} KB, over ${LIMIT_KB} KB. Split it by topic.`);
  }
  const lines = text.split('\n');
  if (lines.length > CONTENTS_AFTER) {
    const top = lines.slice(0, CONTENTS_WITHIN).join('\n');
    const listed = new Set(links(top).map((href) => href.replace(/^#/, '')));
    const sections = headings(text).filter((h) => h.level === SECTION_LEVEL);
    const missing = sections.filter((h) => listed.has(h.anchor) === false);
    if (missing.length > 0) {
      problems.push(
        `${name} is ${lines.length} lines, and its contents list does not link ${missing.map((h) => `#${h.anchor}`).join(', ')}.`,
      );
    }
  }
}

for (const file of [...files, POINTER]) {
  const name = relative(ROOT, file);
  for (const href of links(readFileSync(file, 'utf8'))) {
    if (/^[a-z]+:/.test(href)) {
      continue;
    }
    const [path, anchor] = href.split('#');
    const target = path === '' ? file : join(dirname(file), path);
    if (existsSync(target) === false) {
      problems.push(`${name} links to ${href}, which does not exist.`);
      continue;
    }
    const isMarkdown = target.endsWith('.md');
    if (anchor && isMarkdown) {
      const known = anchors.get(target) ?? new Set(headings(readFileSync(target, 'utf8')).map((h) => h.anchor));
      if (known.has(anchor) === false) {
        problems.push(`${name} links to ${href}, and ${relative(ROOT, target)} has no such heading.`);
      }
    }
  }
}

/** A range's alternatives, each with every version padded to three parts: `^4 || 16` to `^4.0.0`, `16.0.0`. */
function normalRange(range) {
  const pad = (comparator) => {
    const match = comparator.match(/^([~^]|[<>]=?|=)?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[\w.]+)?$/);
    if (match === null) {
      return comparator;
    }
    const [, op = '', major, minor = '0', patch = '0', pre = ''] = match;
    return `${op}${major}.${minor}.${patch}${pre}`;
  };
  return range
    .split(/\s*\|\|\s*|\s+or\s+/)
    .map((alternative) => alternative.trim().split(/\s+/).map(pad).join(' '))
    .sort()
    .join(' || ');
}

/** The packages and range of each row of the Versions table. A cell's prose after `(` or `,` is not the range. */
function versionRows(text) {
  const lines = text.split('\n');
  const start = lines.indexOf(VERSIONS_HEADING);
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines
    .slice(start, end === -1 ? undefined : end)
    .filter((line) => line.startsWith('|'))
    .slice(2)
    .map((line) => {
      const [packages, version] = line.split('|').slice(1, -1);
      const names = [...packages.split(' (')[0].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
      const range = version.replace(/`/g, '').split(/ \(|,/)[0].trim();
      return { names, range };
    });
}

/**
 * Whether a caret range admits a version. On 0.x a caret holds the minor, so `^0.20` refuses 0.26.
 * Only the major and minor are compared: the table names no patch the kit has to be past.
 */
function caretAdmits(range, version) {
  const wanted = range.match(/^\^(\d+)(?:\.(\d+))?/);
  const [major, minor] = version.split('.');
  if (wanted === null) {
    return false;
  }
  const [, wantedMajor, wantedMinor = '0'] = wanted;
  const isZeroMajor = wantedMajor === '0';
  if (isZeroMajor) {
    return major === '0' && minor === wantedMinor;
  }
  return major === wantedMajor && Number(minor) >= Number(wantedMinor);
}

const SKILL = join(SKILL_DIR, 'SKILL.md');
const rows = versionRows(readFileSync(SKILL, 'utf8'));
const {
  name: kitName,
  version: kitVersion,
  peerDependencies = {},
} = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
if (rows === undefined) {
  problems.push(`skill/SKILL.md has no "${VERSIONS_HEADING}" section.`);
} else {
  const listed = new Map(rows.flatMap(({ names, range }) => names.map((name) => [name, range])));
  for (const [name, peer] of Object.entries(peerDependencies)) {
    const range = listed.get(name);
    if (range === undefined) {
      problems.push(`skill/SKILL.md's Versions table has no row for the peer ${name} (${peer}).`);
    } else if (normalRange(range) !== normalRange(peer)) {
      problems.push(
        `skill/SKILL.md's Versions table gives ${name} ${range}, and package.json's peer range is ${peer}.`,
      );
    }
  }
  const kitRange = listed.get(kitName);
  if (kitRange === undefined) {
    problems.push(`skill/SKILL.md's Versions table has no row for ${kitName}.`);
  } else if (caretAdmits(kitRange, kitVersion) === false) {
    problems.push(
      `skill/SKILL.md's Versions table gives ${kitName} ${kitRange}, which does not admit its version ${kitVersion}.`,
    );
  }
}

if (problems.length > 0) {
  console.error("The skill's files are out of shape:\n");
  for (const problem of problems) {
    console.error(`  ${problem}`);
  }
  process.exit(1);
}
console.log(
  `${files.length} skill files: each within ${LIMIT_KB} KB, each link resolves, the Versions table matches the peers.`,
);
