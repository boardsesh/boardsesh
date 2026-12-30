/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { jobBlocks, withoutCommentLines } from './helpers/workflow-yaml';

const workflowSource = readFileSync('.github/workflows/background-worker-image.yml', 'utf8');

describe('worker image handoff', () => {
  it('only builds and attests images, with no homelab credentials or dispatch', () => {
    expect([...jobBlocks(workflowSource).keys()]).toEqual(['image']);
    expect(workflowSource).not.toMatch(/dispatch-homelab|HOMELAB_|environment:|repository_dispatch|\/dispatches/);
    expect(workflowSource).toContain('actions/attest-build-provenance@');
    expect(workflowSource).toContain('subject-digest: ${{ steps.image.outputs.digest }}');
    expect([...workflowSource.matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map((match) => match[1])).toEqual([
      'GITHUB_TOKEN',
    ]);
  });
});

describe('background-worker-image.yml: image job exposes its digest', () => {
  it('declares a job-level digest output sourced from the build step', () => {
    const block = jobBlocks(workflowSource).get('image') ?? [];
    const joined = block.join('\n');
    expect(joined).toMatch(/digest:\s*\$\{\{\s*steps\.image\.outputs\.digest\s*\}\}/);
  });
});

describe('background-worker-image.yml: no self-hosted or pull_request_target exposure', () => {
  it('has no pull_request_target trigger anywhere in the workflow', () => {
    const lines = withoutCommentLines(workflowSource);
    expect(lines.some((line) => line.trim().startsWith('pull_request_target'))).toBe(false);
  });

  it('has no self-hosted runs-on anywhere in the workflow', () => {
    const lines = withoutCommentLines(workflowSource);
    const runsOnLines = lines.filter((line) => line.trim().startsWith('runs-on:'));
    expect(runsOnLines.length).toBeGreaterThan(0);
    for (const line of runsOnLines) {
      expect(line.toLowerCase()).not.toContain('self-hosted');
    }
  });
});
