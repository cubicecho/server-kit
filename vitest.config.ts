import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // graphql ships two builds, and Vite and Node can pick different ones, whose instanceof checks disagree. Every
    // import takes the one Node resolves, which the dependencies Vitest leaves to Node load.
    alias: [{ find: /^graphql$/, replacement: fileURLToPath(import.meta.resolve('graphql')) }],
  },
  test: { pool: 'threads', include: ['src/**/*.test.ts'] },
});
