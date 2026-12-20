import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { name: 'docs-links', environment: 'node', include: ['**/__tests__/**/*.test.ts'] },
});
