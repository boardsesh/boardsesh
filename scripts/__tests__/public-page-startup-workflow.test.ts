/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';
import { parse } from 'yaml';

type WorkflowStep = {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  'working-directory'?: string;
  with?: Record<string, unknown>;
};
const workflow = parse(
  readFileSync(new URL('../../.github/workflows/public-page-startup.yml', import.meta.url), 'utf8'),
) as {
  permissions: Record<string, string>;
  on: { pull_request: { paths: string[] }; workflow_dispatch: { inputs: Record<string, { required: boolean }> } };
  jobs: { compare: { if: string; steps: WorkflowStep[] } };
};

describe('isolated public startup comparison', () => {
  it('accepts explicit revisions with read-only permissions and a same-repository first-run trigger', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.on.workflow_dispatch.inputs.baseline_sha.required).toBe(true);
    expect(workflow.on.workflow_dispatch.inputs.candidate_sha.required).toBe(true);
    expect(workflow.on.pull_request.paths).toContain('.github/workflows/public-page-startup.yml');
    expect(workflow.jobs.compare.if).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    for (const checkout of workflow.jobs.compare.steps.filter((step) => step.uses?.startsWith('actions/checkout@'))) {
      expect(checkout.with?.['persist-credentials']).toBe(false);
    }
  });

  it('builds sequentially before measuring and keeps successful comparison evidence', () => {
    const steps = workflow.jobs.compare.steps;
    expect(steps.find((step) => step.uses === 'voidzero-dev/setup-vp@v1')?.with?.['run-install']).toBe(false);
    const baselineBuild = steps.findIndex((step) => step.name === 'Build baseline production output');
    const candidateBuild = steps.findIndex((step) => step.name === 'Build candidate production output');
    const measurement = steps.findIndex((step) => step.name === 'Compare cold mobile page startup');
    expect(baselineBuild).toBeGreaterThanOrEqual(0);
    expect(candidateBuild).toBeGreaterThan(baselineBuild);
    expect(measurement).toBeGreaterThan(candidateBuild);
    for (const buildIndex of [baselineBuild, candidateBuild]) {
      expect(steps[buildIndex].run).toContain('vp run --no-cache --concurrency-limit 1 build:web');
    }
    expect(steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'))?.if).toBe('always()');
    expect(JSON.stringify(workflow)).not.toContain('secrets.');
  });
});
