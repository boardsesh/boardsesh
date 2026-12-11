import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { name: 'store-links', environment: 'node', include: ['src/**/*.test.ts'] } });
