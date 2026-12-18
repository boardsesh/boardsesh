import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = resolve(import.meta.dirname, '../../..');
type Step = { name?: string; uses?: string; run?: string; with?: Record<string, string> };
type Workflow = {
  on: { pull_request?: { paths: string[] } };
  env: Record<string, string>;
  permissions: Record<string, string>;
  jobs: Record<string, { needs: string | string[]; if: string; steps: Step[] }>;
};
function workflow(name: string): Workflow {
  return parse(readFileSync(join(root, '.github/workflows', name), 'utf8')) as Workflow;
}

const production = workflow('production-deploy.yml');
const prepare = production.jobs['prepare-app-web'];
const deploy = production.jobs['deploy-app-web'];
const transfer = deploy.steps.find((step) => step.name?.startsWith('Verify production origins'))?.run;
if (!transfer) {
  throw new Error('Missing exported bundle verification');
}

describe('browser export preparation', () => {
  it('exports in parallel on mixed releases, with no deploy credentials', () => {
    expect(prepare.needs).toBe('detect-changes');
    expect(prepare.if).toContain("needs.detect-changes.outputs.app_changed == 'true'");
    expect(prepare.if).toContain(
      "needs.detect-changes.outputs.web_changed == 'true' || needs.detect-changes.outputs.backend_changed == 'true'",
    );
    expect(JSON.stringify(prepare)).not.toMatch(/secrets\.|production-backend|wrangler/);
    expect(deploy.needs).toContain('prepare-app-web');
    expect(transfer).toContain('skipped) bash scripts/lib/prepare-expo-web-production.sh');
  });

  it('downloads by exact artifact name only from the current run', () => {
    const download = deploy.steps.find((step) => step.uses?.startsWith('actions/download-artifact@'));
    expect(download?.with).toEqual({
      name: '${{ needs.prepare-app-web.outputs.artifact }}',
      path: '${{ runner.temp }}/prepared-app',
    });
  });

  it('keeps comparison opt-in, read-only and independent from publication', () => {
    const comparison = workflow('expo-web-comparison.yml');
    expect(comparison.on.pull_request?.paths).toEqual(
      expect.arrayContaining([
        'scripts/lib/patch-expo-web-pwa-manifest.mjs',
        'scripts/lib/inspect-expo-web-export.mjs',
      ]),
    );
    expect(comparison.permissions).toEqual({ contents: 'read' });
    expect(comparison.jobs.compare.if).toContain("vars.EXPO_WEB_COMPARE == 'true'");
    expect(comparison.jobs.compare.if).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(JSON.stringify(comparison)).not.toMatch(/upload-artifact|secrets\.|wrangler/);
    expect(comparison.env).toEqual(
      Object.fromEntries(Object.entries(production.env).filter(([key]) => key.startsWith('EXPO_PUBLIC_'))),
    );
  });
});

describe('browser export integrity', () => {
  let runner: string;
  afterEach(() => {
    if (runner) {
      rmSync(runner, { recursive: true, force: true });
    }
  });

  function restore(preparation: string, environment = 'production-web', corrupt = false) {
    runner = mkdtempSync(join(tmpdir(), 'expo-production-transfer-'));
    const output = join(runner, 'prepared-app');
    const bundle = join(output, 'app-standalone/_expo/static/js/web');
    mkdirSync(bundle, { recursive: true });
    writeFileSync(
      join(bundle, 'entry.js'),
      [
        'ws.boardsesh.com',
        'www.boardsesh.com',
        'o4510644927660032.ingest.us.sentry.io',
        'example-key',
        environment,
      ].join(' '),
    );
    const archive = join(output, 'app-standalone.tar');
    execFileSync('tar', ['-cf', archive, '-C', output, 'app-standalone']);
    const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
    return spawnSync('bash', ['-c', transfer!], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_WORKSPACE: root,
        RUNNER_TEMP: runner,
        EXPECTED_DIGEST: corrupt ? '0'.repeat(64) : digest,
        PREPARATION: preparation,
        POSTHOG_KEY: 'example-key',
      },
    });
  }

  it('accepts a verified production export', () => {
    const result = restore('success');
    expect(result.status, result.stderr).toBe(0);
  });

  it('rejects tampering before extraction', () => {
    expect(restore('success', 'production-web', true).status).not.toBe(0);
  });

  it('rejects a preview bundle with a valid digest', () => {
    expect(restore('success', 'preview-web').status).not.toBe(0);
  });

  it.each(['failure', 'cancelled'])('stops publication on preparation %s', (status) => {
    expect(restore(status).status).not.toBe(0);
  });
});
