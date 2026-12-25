/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type WorkflowStep = { id?: string; env: Record<string, string>; run: string };
type Platform = 'ios' | 'android';

const source = readFileSync(resolve(import.meta.dirname, '../../.github/workflows/mobile-ota-boot-check.yml'), 'utf8');
const workflow = parse(source) as {
  on: { workflow_call: { inputs: { release_platform: { default: string } } } };
  jobs: Record<Platform | 'resolve' | 'verdict', { if?: string; steps: WorkflowStep[] }>;
};
const resolver = workflow.jobs.resolve.steps.find((step) => step.id === 'receipt')!;
const verdict = workflow.jobs.verdict.steps.find((step) => step.id === 'verdict')!;
const repository = 'boardsesh/boardsesh';
const commitHash = 'a'.repeat(40);
const target = {
  runtimeVersion: 'b'.repeat(40),
  bundleSha256: 'c'.repeat(64),
  updateId: '61b79e19-19e8-4206-8dc0-225bb8895b37',
};

function runStep(step: WorkflowStep, environment: Record<string, string>) {
  const directory = mkdtempSync(join(tmpdir(), 'release-ota-boot-'));
  const output = join(directory, 'output');
  try {
    const result = spawnSync('bash', ['-e', '-c', step.run], {
      cwd: directory,
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: join(directory, 'summary'),
        EVENT_NAME: 'workflow_dispatch',
        ...environment,
      },
      encoding: 'utf8',
    });
    return {
      status: result.status,
      error: result.stderr + result.stdout,
      outputs: result.status === 0 ? readFileSync(output, 'utf8') : '',
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('single-platform OTA release boot check', () => {
  it('defaults to normal coverage and honours the scope in both the gate and verdict', () => {
    expect(workflow.on.workflow_call.inputs.release_platform.default).toBe('');
    // `covered` is only ever set on a pull request (#9247), so a release run always passes that part.
    const notCovered = "needs.resolve.outputs.covered != 'true'";
    expect(workflow.jobs.ios.if).toBe(`${notCovered} && inputs.release_platform != 'android'`);
    expect(workflow.jobs.android.if).toBe(
      `${notCovered} && inputs.release_platform != 'ios' && needs.resolve.outputs.ios_only_release != 'true'`,
    );
    for (const step of [resolver, verdict]) {
      expect(step.env.RELEASE_PLATFORM).toBe('${{ inputs.release_platform }}');
    }
  });

  describe.each(['ios', 'android'] as const)('%s', (platform) => {
    const sibling: Platform = platform === 'ios' ? 'android' : 'ios';
    const receipt = { commitHash, platforms: { [platform]: target } };
    const resolveReceipt = (overrides: Record<string, string> = {}) =>
      runStep(resolver, {
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REPOSITORY: repository,
        GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/mobile-release-ota.yml@refs/heads/main`,
        REF: commitHash,
        UPDATE_BRANCH: `pr-release-${platform}`,
        RELEASE_PLATFORM: platform,
        RECEIPT_JSON: JSON.stringify(receipt),
        PROTECTED_DISPATCH: 'false',
        ...overrides,
      });

    it('binds the merged SHA and exact uploaded bytes for boot', () => {
      const result = resolveReceipt();
      expect(result.status, result.error).toBe(0);
      expect(result.outputs).toContain(`commit=${commitHash}\n`);
      expect(result.outputs).toContain(`${platform}_runtime=${target.runtimeVersion}\n`);
      expect(result.outputs).toContain(`"bundleSha256":"${target.bundleSha256}"`);
      expect(result.outputs).toContain(`"updateId":"${target.updateId}"`);
      expect(result.outputs).toContain('ios_only_release=false\n');
    });

    it('rejects other workflows, branches, dispatches and incomplete evidence', () => {
      const invalidRequests: Record<string, string>[] = [
        { GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/mobile-ota-stable-release.yml@refs/heads/main` },
        { GITHUB_REF: 'refs/heads/other' },
        { EVENT_NAME: 'pull_request' },
        { PROTECTED_DISPATCH: 'true' },
        { RELEASE_PLATFORM: 'other' },
        { UPDATE_BRANCH: `pr-release-${sibling}` },
        { REF: '' },
        { REF: 'b'.repeat(40) },
        { RECEIPT_JSON: '' },
      ];
      for (const overrides of invalidRequests) {
        expect(resolveReceipt(overrides).status, JSON.stringify(overrides)).not.toBe(0);
      }
      for (const changes of [
        { sourceArtifactId: 42 },
        { platforms: { ios: target, android: target } },
        { platforms: { [sibling]: target } },
        { platforms: { [platform]: { ...target, bundleSha256: null } } },
        { platforms: { [platform]: { ...target, runtimeVersion: 'other' } } },
        { platforms: { [platform]: { ...target, updateId: '' } } },
      ]) {
        const result = resolveReceipt({ RECEIPT_JSON: JSON.stringify({ ...receipt, ...changes }) });
        expect(result.status, JSON.stringify(changes)).not.toBe(0);
      }
    });

    it('requires an intentionally skipped sibling and a successful selected launch', () => {
      const selectedJob = platform.toUpperCase();
      const otherJob = sibling.toUpperCase();
      const judge = (overrides: Record<string, string> = {}) =>
        runStep(verdict, {
          RESOLVE_RESULT: 'success',
          IOS_ONLY_RELEASE: 'false',
          RELEASE_PLATFORM: platform,
          [`${selectedJob}_RESULT`]: 'success',
          [`${selectedJob}_PASSED`]: 'true',
          [`${otherJob}_RESULT`]: 'skipped',
          [`${otherJob}_PASSED`]: '',
          ...overrides,
        });
      expect(judge().outputs).toBe('passed=true\n');
      expect(judge({ RESOLVE_RESULT: 'failure' }).status).toBe(1);
      expect(judge({ EVENT_NAME: 'push' }).status).toBe(1);
      expect(judge({ [`${selectedJob}_PASSED`]: 'false' }).status).toBe(1);
      for (const result of ['skipped', 'cancelled', 'failure', '']) {
        expect(judge({ [`${selectedJob}_RESULT`]: result }).status).toBe(1);
      }
      for (const result of ['success', 'failure', 'cancelled', '']) {
        expect(judge({ [`${otherJob}_RESULT`]: result }).status).toBe(1);
      }
    });
  });
});
