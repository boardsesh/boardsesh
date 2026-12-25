/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

interface Step {
  id?: string;
  uses?: string;
  if?: string;
  name?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  run?: string;
}
interface Workflow {
  on: Record<string, { branches: string[]; types: string[] }>;
  env: Record<string, string>;
  jobs: Record<
    string,
    {
      steps: Step[];
      environment?: string;
      concurrency?: { group: string };
      if?: string;
      with?: Record<string, string>;
    }
  >;
}

function workflow(name: string): Workflow {
  return parse(readFileSync(resolve(import.meta.dirname, `../../.github/workflows/${name}.yml`), 'utf8')) as Workflow;
}
const release = workflow('mobile-release-ota');
const review = workflow('mobile-release-pr');
const { route, target, stage, boot, publish } = release.jobs;
const mergeSha = 'a'.repeat(40);
const branches = ['release/ios/*', 'release/android/*'];
const repository = { owner: 'boardsesh', repo: 'boardsesh' };

function dispatch(branch: string, merged = true, sha = mergeSha) {
  const script = route.steps[0].with!.script;
  const createWorkflowDispatch = vi.fn();
  const context = {
    repo: repository,
    payload: {
      pull_request: {
        merged,
        number: 45,
        merge_commit_sha: sha,
        base: { ref: branch },
      },
    },
  };
  return {
    createWorkflowDispatch,
    result: runInNewContext(`(async () => {${script}})()`, {
      github: { rest: { actions: { createWorkflowDispatch } } },
      context,
    }) as Promise<void>,
  };
}

describe('routing a maintenance merge', () => {
  it('has no direct push, branch or label trigger and runs no candidate code in pull_request_target', () => {
    expect(Object.keys(release.on)).toEqual(['pull_request_target', 'workflow_dispatch']);
    expect(release.on.pull_request_target).toEqual({ branches, types: ['closed'] });
    expect(route.if).toContain('github.event.pull_request.merged == true');
    expect(route.steps).toHaveLength(1);
    expect(route.steps[0].uses).toMatch(/^actions\/github-script@[a-f0-9]{40}$/);
    expect(route.environment).toBeUndefined();
    expect(target.if).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
  });

  it.each(['ios', 'android'])('routes only %s to a fresh main run with the exact merge', async (platform) => {
    const { result, createWorkflowDispatch } = dispatch(`release/${platform}/2.9.0`);
    await result;
    expect(createWorkflowDispatch).toHaveBeenCalledExactlyOnceWith({
      ...repository,
      workflow_id: 'mobile-release-ota.yml',
      ref: 'main',
      inputs: { mode: 'publish', platform, version: '2.9.0', pr: '45', merge_sha: mergeSha },
    });
  });

  it.each([
    ['release/ios/2.9.0', false, mergeSha],
    ['main', true, mergeSha],
    ['release/ios/2.9', true, mergeSha],
    ['release/android/2.9.0/test', true, mergeSha],
    ['release/android/2.9.0', true, 'HEAD'],
  ] as const)('declines %s (merged %s, SHA %s)', async (branch, merged, sha) => {
    const { result, createWorkflowDispatch } = dispatch(branch, merged, sha);
    await expect(result).rejects.toThrow('Invalid release');
    expect(createWorkflowDispatch).not.toHaveBeenCalled();
  });
});

describe('trusted publication boundaries', () => {
  it('pins the preview to the checked head and filters unrelated lifecycle events', () => {
    expect(review.on.pull_request).toEqual({ branches, types: ['opened', 'reopened', 'synchronize'] });
    expect(review.env.SOURCE_SHA).toBe('${{ github.event.pull_request.head.sha }}');
    expect(
      review.jobs['release-ota-check'].steps.some((step) => step.run?.includes('mobile-release-ota.ts review')),
    ).toBe(true);
    expect(JSON.stringify(review.jobs['release-ota-check'])).not.toContain('EOO_TOKEN');
    expect(JSON.stringify(review.jobs.preview)).toContain('PREVIEW_PR_NUMBER');
  });

  it('matches production configuration for both exports', () => {
    const production = workflow('mobile-ota-production').env;
    for (const [name, contents] of Object.entries(production)) {
      if (name.startsWith('EXPO_PUBLIC_')) {
        expect(release.env[name], name).toBe(contents);
        expect(review.env[name], name).toBe(contents);
      }
    }
    expect(release.env.RELEASE_BRANCH).toBe('release/${{ inputs.platform }}/${{ inputs.version }}');
    expect(target.steps.find((step) => step.id === 'writer')?.with?.['permission-workflows']).toBe('write');
  });

  it('builds without publication credentials and gates on booting the archived candidate', () => {
    const build = release.jobs.export;
    expect(build.if).toContain("needs.target.outputs.action == 'build'");
    expect(build.environment).toBe('ota-preview');
    expect(JSON.stringify(build)).not.toMatch(/EOO_TOKEN|SENTRY_AUTH_TOKEN|OTA_PUSH_APP/);
    for (const job of [stage, publish]) {
      expect(job.steps.find((step) => step.uses?.startsWith('actions/download-artifact'))?.with?.['artifact-ids']).toBe(
        '${{ needs.export.outputs.artifact }}',
      );
    }
    expect(boot.with).toMatchObject({
      release_platform: '${{ inputs.platform }}',
      receipt_json: '${{ needs.stage.outputs.receipt }}',
    });
    expect(publish.if).toContain(
      "needs.boot.outputs.passed == 'true' && needs.boot.outputs.sha == needs.target.outputs.commit",
    );
    expect(JSON.stringify(publish)).not.toContain('path":".boardsesh/app');
  });

  it('rechecks fresh main and live control inside the production lock and blocks upload without an idle runtime', () => {
    expect(target.concurrency?.group).toBe('mobile-ota-production');
    expect(publish.concurrency).toEqual(target.concurrency);
    expect(publish.steps[0].with?.ref).toBe('main');
    expect(publish.steps.find((step) => step.id === 'source')?.env?.MAIN_SHA).toBe(
      '${{ steps.latest.outputs.commit }}',
    );
    const ids = publish.steps.map((step) => step.id).filter(Boolean);
    expect(ids).toEqual(['latest', 'source', 'gate', 'unlock', 'live', 'writer']);
    expect(
      publish.steps.some((step) => step.if?.includes("steps.unlock.outcome != 'success'") && step.run === 'exit 1'),
    ).toBe(true);
    expect(publish.steps.filter((step) => step.run?.includes('mobile-release-ota.ts gate'))).toHaveLength(2);
    expect(publish.steps.at(-2)?.run).toContain('mobile-release-ota.ts record');
  });
});
