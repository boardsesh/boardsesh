import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface ProbeStep {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, string | number | boolean>;
}

interface ProbeWorkflow {
  on: Record<string, { paths: string[] }>;
  permissions: Record<string, string>;
  env?: Record<string, string>;
  concurrency: { group: string; 'cancel-in-progress': boolean };
  jobs: Record<
    string,
    {
      if: string;
      'runs-on': string;
      'timeout-minutes': number;
      permissions?: Record<string, string>;
      env?: Record<string, string>;
      steps: ProbeStep[];
    }
  >;
}

const repositoryRoot = resolve(import.meta.dirname, '../..');
const workflowSource = readFileSync(resolve(repositoryRoot, '.github/workflows/ios-simulator-boot-probe.yml'), 'utf8');
const workflow = parse(workflowSource) as ProbeWorkflow;
const probe = workflow.jobs['boot-probe'];

describe('iOS boot-only diagnostic workflow', () => {
  it('runs only same-repository PR diagnostics with read-only access and bounded comparison capacity', () => {
    expect(Object.keys(workflow.on)).toEqual(['pull_request']);
    expect(probe.if).toBe('github.event.pull_request.head.repo.full_name == github.repository');
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(probe.permissions).toBeUndefined();
    expect(probe['runs-on']).toBe('xcode-27-xlarge');
    expect(probe['timeout-minutes']).toBe(20);
    expect(workflow.concurrency).toEqual({
      group: 'ios-simulator-boot-probe-${{ github.event.pull_request.number }}',
      'cancel-in-progress': true,
    });
    expect(workflow.env).toBeUndefined();
    expect(probe.env).toBeUndefined();
    expect(probe.steps.every((step) => step.env === undefined)).toBe(true);
    expect(workflowSource).not.toMatch(/secrets\.|pull_request_target/);
    expect(probe.steps.find((step) => step.uses === 'actions/checkout@v4')?.with).toEqual({
      'persist-credentials': false,
    });
  });

  it('tests before one boot-only invocation and retains failure evidence', () => {
    const shellCommands = probe.steps.flatMap((step) => (step.run === undefined ? [] : [step.run]));
    expect(shellCommands).toEqual([
      'vp install --frozen-lockfile',
      'vp test run --project scripts scripts/__tests__/ios-simulator-boot-probe.test.ts scripts/__tests__/ios-simulator-boot-probe-workflow.test.ts --reporter=agent',
      'vp exec tsx scripts/ios-simulator-boot-probe.ts --evidence-dir .boardsesh/ios-boot-probe',
    ]);
    expect(shellCommands.join('\n')).not.toMatch(/xcodebuild|prebuild|simctl (install|launch)|ReleaseLaunch/);
    const evidence = probe.steps.find((step) => step.uses === 'actions/upload-artifact@v4');
    expect(evidence?.if).toBe('always()');
    expect(evidence?.with).toMatchObject({
      path: '.boardsesh/ios-boot-probe',
      'retention-days': 14,
      'if-no-files-found': 'warn',
    });
    const probeStep = probe.steps.find((step) => step.name === 'Observe one fresh simulator boot');
    expect(probeStep?.if).toBeUndefined();
  });

  it('path-gates the complete diagnostic without changing native app qualification inputs', () => {
    expect(workflow.on.pull_request.paths).toEqual([
      '.github/workflows/ios-simulator-boot-probe.yml',
      'scripts/ios-simulator-boot-probe.ts',
      'scripts/lib/ios-boot-probe*.ts',
      'scripts/__tests__/ios-simulator-boot-probe*.test.ts',
      'docs/qa/ios-simulator-boot-probe.md',
    ]);
    const releaseWorkflow = parse(readFileSync(resolve(repositoryRoot, '.github/workflows/ios-rn-ci.yml'), 'utf8')) as {
      on: { pull_request: { paths: string[] } };
    };
    expect(releaseWorkflow.on.pull_request.paths).not.toContain('scripts/ios-simulator-boot-probe.ts');
    expect(releaseWorkflow.on.pull_request.paths).not.toContain('.github/workflows/ios-simulator-boot-probe.yml');
    const nativeAction = readFileSync(resolve(repositoryRoot, '.github/actions/mobile-native-gate/action.yml'), 'utf8');
    expect(nativeAction).not.toContain('ios-simulator-boot-probe');
    expect(nativeAction).not.toContain('ios-boot-probe');
  });
});
