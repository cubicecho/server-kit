// Reads and writes the Versions table of `skill/SKILL.md`, for `check-skill-files.mjs`, which holds it to the peers and
// the kit's version, and `set-kit-version.mjs`, which writes the kit's own row at a release. One parser, so a row the
// check accepts is one the release can write.

/** The heading of the section that holds the table. Only rows inside it are read. */
export const VERSIONS_HEADING = '## Versions';

/**
 * Splits a row of the table into its cells, between the outer pipes.
 *
 * @param line - The row.
 * @returns Its cells, untrimmed.
 */
function cellsOf(line) {
  return line.split('|').slice(1, -1);
}

/**
 * Reads the range from a Version cell. A cell's prose after `(` or `,` is not the range.
 *
 * @param cell - The cell.
 * @returns The range, without backticks.
 */
function rangeOf(cell) {
  return cell.replace(/`/g, '').split(/ \(|,/)[0].trim();
}

/**
 * Finds the table's rows.
 *
 * @param lines - The file's lines.
 * @returns The index of each row below the header and separator, or undefined when there is no Versions section.
 */
function rowIndexes(lines) {
  const start = lines.indexOf(VERSIONS_HEADING);
  if (start === -1) {
    return undefined;
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const stop = end === -1 ? lines.length : end;
  const rows = [];
  for (let index = start + 1; index < stop; index += 1) {
    if (lines[index].startsWith('|')) {
      rows.push(index);
    }
  }
  return rows.slice(2);
}

/**
 * The packages and range of each row of the Versions table. A cell's prose after `(` or `,` is not the range, nor a
 * package cell's after ` (`.
 *
 * @param text - `skill/SKILL.md`.
 * @returns Each row's package names and range, or undefined when there is no Versions section.
 */
export function versionRows(text) {
  const lines = text.split('\n');
  const indexes = rowIndexes(lines);
  if (indexes === undefined) {
    return undefined;
  }
  return indexes.map((index) => {
    const [packages = '', version = ''] = cellsOf(lines[index]);
    const names = [...packages.split(' (')[0].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    return { names, range: rangeOf(version), index };
  });
}

/**
 * Gives a package a new range in the Versions table, keeping the rest of its row as it is.
 *
 * @param text - `skill/SKILL.md`.
 * @param name - The package.
 * @param range - Its new range.
 * @returns The new text, or undefined when the table has no row for the package.
 */
export function withRange(text, name, range) {
  const row = versionRows(text)?.find(({ names }) => names.includes(name));
  if (row === undefined) {
    return undefined;
  }
  const lines = text.split('\n');
  const cells = cellsOf(lines[row.index]);
  cells[1] = cells[1].replace(row.range, range);
  lines[row.index] = `|${cells.join('|')}|`;
  return lines.join('\n');
}
