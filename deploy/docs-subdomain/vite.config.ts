import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    name: 'deploy-docs-subdomain',
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
});
