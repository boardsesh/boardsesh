/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  id?: string;
  if?: string;
  uses?: string;
  with?: Record<string, unknown>;
  run?: string;
  env?: Record<string, string>;
  'working-directory'?: string;
  'continue-on-error'?: boolean;
}

interface Job {
  if?: string;
  needs?: string[];
  outputs?: Record<string, string>;
  steps: Step[];
  env?: Record<string, string>;
  permissions?: Record<string, string>;
  'runs-on': string;
  'continue-on-error'?: boolean;
}

const { jobs, on } = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  jobs: Record<string, Job>;
  on: { pull_request: { types: string[] } };
};
const signal = parse(readFileSync('.github/workflows/mobile-ota-check.yml', 'utf8')) as {
  env: Record<string, string>;
  on: { pull_request: { paths: string[] } };
};
const freeze = jobs['native-freeze'];
const enforce = freeze.steps.at(-1)!;

describe('required native freeze check', () => {
  it('covers all PRs to main touching OTA inputs, including forks and Dependabot, only during a freeze', () => {
    expect(on.pull_request.types).toEqual(expect.arrayContaining(['opened', 'synchronize', 'reopened', 'edited']));
    expect(freeze.needs).toEqual(['changes']);
    expect(freeze.if?.replace(/\s+/g, ' ')).toBe(
      "github.event_name == 'pull_request' && github.base_ref == 'main' && vars.MOBILE_NATIVE_FREEZE == 'true' && " +
        "(needs.changes.outputs.mobile == 'true' || needs.changes.outputs.mobileDeps == 'true' || " +
        "needs.changes.outputs.rootCi == 'true' || needs.changes.outputs.nativeFreezeTools == 'true')",
    );
    const groups = parse(String(jobs.changes.steps.find((step) => step.id === 'filter')?.with?.filters)) as Record<
      string,
      string[]
    >;
    const matched = ['mobile', 'mobileDeps', 'rootCi', 'nativeFreezeTools'].flatMap((name) => {
      expect(jobs.changes.outputs?.[name]).toContain(`steps.filter.outputs.${name}`);
      return groups[name];
    });
    expect(matched).toEqual(expect.arrayContaining(signal.on.pull_request.paths));
    const contract = jobs.guards.steps.find((step) => step.id === 'native-freeze-contract');
    expect(contract?.if).toContain("needs.changes.outputs.nativeFreezeTools == 'true'");
    for (const name of ['mobile-native-release', 'ios-testflight-rn', 'android-apk-rn']) {
      expect(groups.nativeFreezeTools).toContain(`.github/workflows/${name}.yml`);
    }
    for (const name of ['ci-native-freeze', 'native-release-freeze']) {
      const path = `scripts/__tests__/${name}.test.ts`;
      expect(groups.nativeFreezeTools).toContain(path);
      expect(contract?.run).toContain(path);
    }
    expect(jobs['ci-status'].needs).toContain('native-freeze');
    expect(freeze['continue-on-error']).toBeUndefined();
    expect(freeze.steps.every((step) => !step.if && !step['continue-on-error'])).toBe(true);
  });

  it('uses a secret-free hosted runner with the same public Expo inputs as the OTA signal', () => {
    expect(freeze['runs-on']).toBe('ubuntu-latest');
    expect(freeze.permissions).toEqual({ contents: 'read' });
    expect(JSON.stringify(freeze)).not.toContain('secrets.');
    expect(freeze.env).toEqual(
      Object.fromEntries(Object.entries(signal.env).filter(([name]) => name.startsWith('EXPO_'))),
    );
  });

  it('checks the event merge parents and installs each tree before comparing both platforms', () => {
    const checkout = freeze.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with).toEqual({ 'fetch-depth': 2, 'persist-credentials': false });
    const prepare = freeze.steps.find((step) => step.run?.includes('git worktree add'));
    expect(prepare?.env).toEqual({
      BASE_SHA: '${{ github.event.pull_request.base.sha }}',
      HEAD_SHA: '${{ github.event.pull_request.head.sha }}',
    });
    expect(prepare?.run).toContain('test "$(git rev-parse HEAD^1)" = "$BASE_SHA"');
    expect(prepare?.run).toContain('test "$(git rev-parse HEAD^2)" = "$HEAD_SHA"');
    expect(prepare?.run).toContain('git worktree add --detach ../native-freeze-base HEAD^1');
    const compareIndex = freeze.steps.findIndex((step) => step.id === 'ota');
    const installs = freeze.steps.slice(0, compareIndex).filter((step) => step.run === 'vp install --frozen-lockfile');
    expect(installs.map((step) => step['working-directory'] ?? '.')).toEqual(['.', '../native-freeze-base']);
    expect(freeze.steps[compareIndex]?.env?.MOBILE_NATIVE_FREEZE).toBe('true');
    expect(freeze.steps[compareIndex]?.run).toBe(
      'vp run check:mobile-ota-compat -- --write-env --base-dir ../native-freeze-base --base-branch main',
    );
    expect(enforce.env).toEqual({
      OVERALL: '${{ steps.ota.outputs.overall }}',
      IOS: '${{ steps.ota.outputs.verdict_ios }}',
      ANDROID: '${{ steps.ota.outputs.verdict_android }}',
    });
  });

  const compatible = 'ota-compatible';
  it.each([
    [compatible, compatible, compatible, 0],
    ['native-change-required', 'native-change-required', compatible, 1],
    ['unknown', compatible, 'unknown', 1],
    ['', compatible, compatible, 1],
    [compatible, '', compatible, 1],
    [compatible, compatible, '', 1],
  ] as const)('requires a complete comparison (%s, iOS %s, Android %s)', (overall, ios, android, status) => {
    const result = spawnSync('bash', ['-e', '-c', enforce.run!], {
      env: { NODE_ENV: 'test', OVERALL: overall, IOS: ios, ANDROID: android },
      encoding: 'utf8',
    });
    expect(result.status).toBe(status);
    if (status !== 0) {
      expect(result.stdout).toContain('::error::MOBILE_NATIVE_FREEZE');
    }
  });
});
