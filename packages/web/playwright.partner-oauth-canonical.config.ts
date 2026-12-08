import { defineConfig } from '@playwright/test';
import allowlistRun from './playwright.partner-oauth.config';

export default defineConfig({
  ...allowlistRun,
  globalSetup: require.resolve('./partner-oauth-e2e/canonical-grant-setup'),
  metadata: { partnerOAuthMode: 'allowlist', firstPartySessionMode: 'better-auth' },
  projects: [
    { name: 'canonical-chromium', use: { browserName: 'chromium' } },
    { name: 'canonical-webkit', use: { browserName: 'webkit' } },
  ],
  testMatch: 'partner-journey.spec.ts',
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/partner-oauth-canonical' }]]
    : 'list',
  outputDir: 'test-results/partner-oauth-canonical/artifacts',
});
