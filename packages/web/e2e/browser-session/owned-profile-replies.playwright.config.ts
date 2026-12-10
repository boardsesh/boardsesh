import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

/** Only local TLS edge/upstream proofs. No application server or database. */
export default defineConfig({
  testDir: '.',
  testMatch: 'owned-profile-replies.proof.ts',
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  outputDir: resolve(__dirname, '../../../../.boardsesh/owned-profile/loopback'),
  reporter: [
    ['list'],
    ['json', { outputFile: resolve(__dirname, '../../../../.boardsesh/owned-profile/loopback-results.json') }],
  ],
  use: { trace: 'off' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
