import { readFileSync } from 'node:fs';

/**
 * Whether the installed postgres-js is 3.4, CI's lowest peer. It reads a connection string differently from 4: it
 * keeps the path percent-encoded, takes no `host` from the query, and mangles a bracketed IPv6 host.
 */
export const IS_DRIVER_3 = (() => {
  const manifest = new URL('../package.json', import.meta.resolve('postgres'));
  const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string };
  return version.startsWith('3.');
})();
