import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    clearMocks: false,
    name: 'board-level',
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
