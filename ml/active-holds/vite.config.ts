import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'active-holds-lab',
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
  },
});
