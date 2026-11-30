import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // graphql ships two builds: Vite follows `module` and Node follows `main`, and their instanceof checks disagree.
    alias: [{ find: /^graphql$/, replacement: resolve(import.meta.dirname, 'node_modules/graphql/index.js') }],
  },
  test: { pool: 'threads', include: ['src/**/*.test.ts'] },
});
