import { defineConfig } from '@playwright/test';
import allowlistRun from './playwright.partner-oauth.config';

/**
 * The partner OAuth journey with `PARTNER_OAUTH_MODE=open` on both servers and
 * the `developer-console` flag forced off: any signed-in account proves its
 * developer email, registers an app in the console, and a climber connects and
 * disconnects it. Each server reads its mode once at startup, so this is its
 * own run with its own stack, after the `allowlist` run, in Chromium only.
 *
 *   vp run test:e2e:partner-oauth      (both runs)
 *
 * See docs/integrations/integration-platform.md, "End-to-end journey".
 */
export default defineConfig({
  ...allowlistRun,
  testIgnore: [],
  testMatch: 'open-registration.spec.ts',
  metadata: { partnerOAuthMode: 'open' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/partner-oauth-open' }]]
    : 'list',
  outputDir: 'test-results/partner-oauth-open/artifacts',
});
