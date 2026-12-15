import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { main } from '../mobile-store-crash-monitor.ts';

type Workflow = {
  permissions: Record<string, string>;
  jobs: Record<
    string,
    {
      if: string;
      environment?: string;
      steps: Array<{
        name?: string;
        uses?: string;
        run?: string;
        env?: Record<string, string>;
        with?: Record<string, unknown>;
      }>;
    }
  >;
};

describe('Apple crash monitoring workflow boundaries', () => {
  const workflow = parseYaml(
    readFileSync(resolve(import.meta.dirname, '../../.github/workflows/mobile-store-crash-monitor.yml'), 'utf8'),
  ) as Workflow;

  it('only gives production credentials to scheduled or manual main runs', () => {
    const monitor = workflow.jobs.monitor;
    expect(monitor.environment).toBe('Production');
    expect(monitor.if).toBe(
      "github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch')",
    );
    expect(workflow.permissions).toEqual({ contents: 'read' });
    const checkout = monitor.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with).toMatchObject({ ref: '${{ github.sha }}', 'persist-credentials': false });
    const credentialSteps = Object.values(workflow.jobs)
      .flatMap((job) => job.steps)
      .filter((step) => Object.values(step.env ?? {}).some((setting) => setting.includes('secrets.APP_STORE_CONNECT')));
    expect(credentialSteps).toHaveLength(1);
    expect(monitor.steps).toContain(credentialSteps[0]);
    expect(credentialSteps[0].env?.INITIALIZE_REPORTS).toContain("github.event_name == 'workflow_dispatch'");
  });

  it('preserves only the aggregate artifact even when monitoring fails', () => {
    const artifact = workflow.jobs.monitor.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(artifact?.with?.path).toBe('.boardsesh/apple-crash-monitor/summary.json');
    expect(artifact?.with?.['if-no-files-found']).toBe('error');
    expect(workflow.jobs.validate.environment).toBeUndefined();
    expect(workflow.jobs.validate.steps.every((step) => step.env === undefined)).toBe(true);
  });

  it('writes unknown coverage rather than zero when credentials are missing', async () => {
    mkdirSync(resolve(import.meta.dirname, '../../.boardsesh'), { recursive: true });
    const directory = mkdtempSync(resolve(import.meta.dirname, '../../.boardsesh/apple-crash-config-'));
    const output = join(directory, 'summary.json');
    const summary = join(directory, 'step-summary.md');
    try {
      expect(await main(['--out', output], { GITHUB_STEP_SUMMARY: summary })).toBe(1);
      expect(JSON.parse(readFileSync(output, 'utf8'))).toMatchObject({
        state: 'configuration-error',
        failed: true,
        reportedCrashes: null,
      });
      expect(readFileSync(summary, 'utf8')).toContain('Reported crashes: unknown.');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('loads with the exact dependency-free production Node command', () => {
    const root = resolve(import.meta.dirname, '../..');
    mkdirSync(join(root, '.boardsesh'), { recursive: true });
    const directory = mkdtempSync(join(root, '.boardsesh/apple-crash-node-'));
    const output = join(directory, 'summary.json');
    try {
      const execution = spawnSync(
        process.execPath,
        ['--experimental-strip-types', 'scripts/mobile-store-crash-monitor.ts', '--out', output],
        {
          cwd: root,
          encoding: 'utf8',
          timeout: 30_000,
          env: {
            ...process.env,
            APP_STORE_CONNECT_API_KEY_ID: undefined,
            APP_STORE_CONNECT_ISSUER_ID: undefined,
            APP_STORE_CONNECT_API_KEY_BASE64: undefined,
            GITHUB_STEP_SUMMARY: undefined,
          },
        },
      );
      expect(execution.error).toBeUndefined();
      expect(execution.status).toBe(1);
      expect(execution.stderr).not.toContain('ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX');
      expect(JSON.parse(readFileSync(output, 'utf8'))).toMatchObject({
        state: 'configuration-error',
        reportedCrashes: null,
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
