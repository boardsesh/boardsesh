/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = { run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Workflow = {
  on: { workflow_dispatch: { inputs: { stage: { options: string[] } } } };
  permissions: Record<string, string>;
  concurrency: Record<string, unknown>;
  jobs: { rollout: { if: string; environment: string; 'runs-on': string; steps: Step[] } };
};
const source = readFileSync('.github/workflows/climb-opinion-rollout.yml', 'utf8');
const workflow: Workflow = parse(source);
const { rollout } = workflow.jobs;
const stages = {
  hold: 'guarded-workers-deployed',
  backfill: 'all-writers-in-write',
  rebuild: 'rehearsal-passed-all-in-read',
  rollback: 'all-back-in-write',
};

describe('manual climb opinion rollout', () => {
  it('confines the serial job to the protected main branch and a hosted runner', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(Object.keys(workflow.jobs)).toEqual(['rollout']);
    expect(workflow.concurrency).toEqual({ group: 'climb-opinion-rollout', 'cancel-in-progress': false });
    expect(rollout.if).toBe(
      "github.repository == 'boardsesh/boardsesh' && github.ref == 'refs/heads/main' && github.ref_protected",
    );
    expect(rollout.environment).toBe('Production');
    expect(rollout['runs-on']).toBe('ubuntu-latest');
  });

  it('passes only runtime credentials to one fixed command after checking the current main SHA', () => {
    expect(source.match(/secrets\.[A-Z_]+/g)).toEqual(['secrets.DATABASE_URL']);
    const { steps } = rollout;
    for (const step of steps.filter((step) => step.uses)) {
      expect(step.uses).toMatch(/@[a-f0-9]{40}$/);
    }
    expect(steps.find((step) => step.uses?.startsWith('actions/checkout@'))?.with).toMatchObject({
      'persist-credentials': false,
      ref: '${{ github.sha }}',
    });
    expect(steps.at(-2)?.run).toContain('git/ref/heads/main');
    expect(steps.at(-1)).toMatchObject({
      env: {
        OPINION_STAGE: '${{ inputs.stage }}',
        OPINION_DATABASE_URL: '${{ secrets.DATABASE_URL }}',
        DATABASE_DIRECT_ENDPOINT: '${{ vars.DATABASE_DIRECT_ENDPOINT }}',
      },
      run: 'vp exec tsx scripts/rollout-climb-opinions.ts',
    });
  });

  it('runs the actual confirmation check for each stage and rejects stale or repeated jobs', () => {
    const check = rollout.steps[0].run!;
    expect(workflow.on.workflow_dispatch.inputs.stage.options).toEqual(Object.keys(stages));
    const confirm = (stage: string, confirmation: string, sha = 'current', attempt = '1') =>
      spawnSync('bash', ['-c', check], {
        env: {
          NODE_ENV: 'test',
          STAGE: stage,
          CONFIRMATION: confirmation,
          EXPECTED_SHA: sha,
          GITHUB_SHA: 'current',
          GITHUB_RUN_ATTEMPT: attempt,
        },
      }).status;
    for (const [stage, confirmation] of Object.entries(stages)) {
      expect(confirm(stage, confirmation)).toBe(0);
      expect(confirm(stage, confirmation, 'old')).toBe(1);
      expect(confirm(stage, confirmation, 'current', '2')).toBe(1);
      expect(confirm(stage, 'wrong')).toBe(1);
    }
    expect(confirm('unknown', stages.hold)).toBe(1);
  });
});
