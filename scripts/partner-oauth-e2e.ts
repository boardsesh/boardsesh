/// <reference types="node" />
// The partner OAuth journey's two passes (#6981 F18), invoked by
// `vp run test:e2e:partner-oauth` (which provides db:up as a task dependency).
// Each pass starts its own backend and www, because a server reads
// PARTNER_OAUTH_MODE once at startup:
//
//   allowlist  packages/web/playwright.partner-oauth.config.ts       Chromium + WebKit
//   open       packages/web/playwright.partner-oauth-open.config.ts  Chromium
//
// Both passes always run, so a red `allowlist` pass still shows the `open`
// result; the exit code is non-zero if either failed. Extra arguments go to
// Playwright in both passes, e.g. `-- --trace off` or `-- --grep consent`. With
// arguments, a pass they filter down to nothing passes instead of failing.
// See docs/integrations/integration-platform.md, "End-to-end journey".

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

const webDirectory = path.resolve(__dirname, '../packages/web');
const PASSES = [
  { mode: 'allowlist', config: 'playwright.partner-oauth.config.ts' },
  { mode: 'open', config: 'playwright.partner-oauth-open.config.ts' },
] as const;

function main(): number {
  const extraArguments = process.argv.slice(2).filter((argument) => argument !== '--');
  const playwrightArguments = extraArguments.length > 0 ? [...extraArguments, '--pass-with-no-tests'] : [];
  const outcomes = PASSES.map(({ mode, config }) => {
    console.info(
      `\n[partner-oauth-e2e] ${mode} pass: playwright test --config=${config} ${playwrightArguments.join(' ')}`,
    );
    const run = spawnSync('vp', ['exec', 'playwright', 'test', `--config=${config}`, ...playwrightArguments], {
      cwd: webDirectory,
      stdio: 'inherit',
    });
    if (run.error) {
      console.error(`[partner-oauth-e2e] ${mode} pass could not start: ${run.error.message}`);
    }
    return { mode, passed: run.status === 0, ended: run.signal ? `signal ${run.signal}` : `exit ${run.status}` };
  });
  console.info('\n[partner-oauth-e2e] summary');
  for (const { mode, passed, ended } of outcomes) {
    console.info(`  ${mode}: ${passed ? 'passed' : `FAILED (${ended})`}`);
  }
  return outcomes.every(({ passed }) => passed) ? 0 : 1;
}

process.exitCode = main();
