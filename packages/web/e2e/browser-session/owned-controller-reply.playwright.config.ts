import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

/** Local edge/upstream proofs only; no application server, database, or downloads. */
export default defineConfig({
  testDir: '.',
  testMatch: 'owned-controller-reply.proof.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  outputDir: resolve(__dirname, '../../../../.boardsesh/held-delete-artifacts/loopback'),
  reporter: [
    ['list'],
    ['json', { outputFile: resolve(__dirname, '../../../../.boardsesh/held-delete-artifacts/loopback-results.json') }],
  ],
  use: { trace: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
