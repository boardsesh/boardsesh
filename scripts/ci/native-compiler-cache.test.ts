/// <reference types="node" />

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

import { lookupCompilerCache, restoreCache, sealCache } from './native-compiler-cache';

const artifactName = 'native-compiler-v1-ios-arm64-example';
const key = 'local-test-secret';
const run = '101';

describe('compiler snapshots', () => {
  let workspace: string;
  let store: string;
  let snapshot: string;
  let destination: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'native-compiler-'));
    store = join(workspace, 'native-compiler');
    snapshot = join(workspace, 'cache.bin');
    destination = join(workspace, 'restored');
    mkdirSync(join(store, 'builtin'), { recursive: true });
    writeFileSync(join(store, 'builtin', 'entry'), 'object bytes');
  });

  afterEach(() => rmSync(workspace, { recursive: true, force: true }));

  it('restores only compiler files, even if credentials are beside the cache directory', async () => {
    writeFileSync(join(workspace, 'release.keystore'), 'unrelated');
    await sealCache(store, snapshot, key, artifactName, run);
    await restoreCache(snapshot, destination, key, artifactName, run);
    expect(readdirSync(destination)).toEqual(['builtin']);
    expect(readFileSync(join(destination, 'builtin', 'entry'), 'utf8')).toBe('object bytes');
  });

  it.each([
    ['a rotated secret', 'new-key', artifactName, run],
    ['a renamed artifact', key, artifactName + '-replacement', run],
    ['another run', key, artifactName, '102'],
  ])('leaves no compiler entries after a rejected snapshot from %s', async (_reason, secret, name, sourceRun) => {
    await sealCache(store, snapshot, key, artifactName, run);
    await expect(restoreCache(snapshot, destination, secret, name, sourceRun)).rejects.toThrow();
    expect(readdirSync(workspace).sort()).toEqual(['cache.bin', 'native-compiler']);
  });

  it('rejects damaged bytes before extraction', async () => {
    await sealCache(store, snapshot, key, artifactName, run);
    const damaged = readFileSync(snapshot);
    damaged[15] ^= 1;
    writeFileSync(snapshot, damaged);
    await expect(restoreCache(snapshot, destination, key, artifactName, run)).rejects.toThrow();
    expect(existsSync(destination)).toBe(false);
  });

  it('never follows a symlink at the cache root', async () => {
    symlinkSync(store, destination);
    await expect(sealCache(destination, snapshot, key, artifactName, run)).rejects.toThrow('compiler cache directory');
    expect(existsSync(snapshot)).toBe(false);
  });

  it('refuses links outside the store and missing keys', async () => {
    await expect(sealCache(store, snapshot, '', artifactName, run)).rejects.toThrow('Missing cache key');
    symlinkSync(workspace, join(store, 'link'));
    await expect(sealCache(store, snapshot, key, artifactName, run)).rejects.toThrow('Unexpected compiler cache entry');
    expect(existsSync(snapshot)).toBe(false);
  });
});

describe('compiler cache provenance', () => {
  afterEach(() => vi.unstubAllGlobals());

  const source = {
    id: 101,
    event: 'workflow_dispatch',
    path: '.github/workflows/ios-testflight-rn.yml',
    status: 'completed',
    conclusion: 'success',
    head_branch: 'main',
    repository: { id: 10 },
    head_repository: { id: 10 },
  };

  it.each([
    ['failed build', { conclusion: 'failure' }],
    ['different workflow', { path: '.github/workflows/mobile-ota-production.yml' }],
    ['fork', { head_repository: { id: 20 } }],
    ['feature branch', { head_branch: 'topic' }],
    ['pull request', { event: 'pull_request' }],
    ['current attempt', { id: 102 }],
  ])('ignores a %s and downloads only by an eligible previous run and artifact ID', async (_label, override) => {
    const get = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ workflow_runs: [{ ...source, id: 103, ...override }, source] }))
      .mockResolvedValueOnce(
        Response.json({
          artifacts: [
            {
              id: 22,
              name: artifactName,
              expired: false,
              size_in_bytes: 123,
              workflow_run: { id: 101, head_branch: 'main' },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', get);
    const selection = await lookupCompilerCache('ios', artifactName, {
      GITHUB_REPOSITORY: 'boardsesh/boardsesh',
      GH_TOKEN: 'test-token',
      GITHUB_RUN_ID: '102',
    });
    expect(selection?.artifact.id).toBe(22);
    expect(get.mock.calls[0][0]).toContain('/workflows/ios-testflight-rn.yml/runs?branch=main&status=success');
    expect(get.mock.calls[1][0]).toContain('/runs/101/artifacts?name=' + artifactName);
    expect(get).toHaveBeenCalledTimes(2);
  });
});

const workflows = '.github/workflows';
const readWorkflow = (filename: string) => parse(readFileSync(join(workflows, filename), 'utf8'));

describe('native build queue and compiler wiring', () => {
  it('coalesces pending automatic runs and preserves each operator request under the release lock', () => {
    const coordinator = readWorkflow('mobile-native-release.yml');
    expect(coordinator.concurrency).toEqual({
      group: "native-release-trigger-${{ github.event_name == 'workflow_dispatch' && github.run_id || 'automatic' }}",
      'cancel-in-progress': false,
    });
    expect(coordinator.jobs.coordinate.concurrency).toEqual({
      group: 'mobile-native-release',
      'cancel-in-progress': false,
      queue: 'max',
    });
    expect(coordinator.on.push).toEqual({ branches: ['main'] });
  });

  it.each([
    ['ios-testflight-rn.yml', 'build-and-upload', 'ios', 'Archive'],
    ['android-apk-rn.yml', 'build-and-release', 'android', 'Build signed arm64 release APK'],
  ])('%s keeps caching optional and signs the exact selected source', (filename, buildId, platform, firstBuild) => {
    const jobs = readWorkflow(filename).jobs;
    type Step = {
      name?: string;
      id?: string;
      uses?: string;
      run?: string;
      if?: string;
      with?: Record<string, unknown>;
      'continue-on-error'?: boolean;
      'timeout-minutes'?: number;
      env?: Record<string, string>;
    };
    const gate: Step[] = jobs.gate.steps;
    const build: Step[] = jobs[buildId].steps;
    for (const steps of [gate, build]) {
      expect(steps.find((step) => step.uses?.startsWith('voidzero-dev/setup-vp'))?.with?.['run-install']).toBe(false);
      expect(steps.filter((step) => step.run === 'vp install --frozen-lockfile')).toHaveLength(1);
    }
    expect(gate.find((step) => step.name === 'Checkout exact native source')?.if).toBe(
      "steps.source.outputs.eligible == 'true' && steps.source.outputs.source_sha != github.workflow_sha",
    );
    expect(build.find((step) => step.id === 'compiler_tools')?.run).toContain(
      'git archive "${{ github.workflow_sha }}"',
    );
    const actions = build.filter((step) => step.uses?.endsWith('/native-compiler-cache'));
    expect(actions).toHaveLength(2);
    for (const step of actions) {
      expect(step['continue-on-error']).toBe(true);
      expect(step['timeout-minutes']).toBeGreaterThan(0);
      expect(step.with).toMatchObject({ platform, secret: '${{ secrets.NATIVE_COMPILER_CACHE_KEY }}' });
    }
    const compile = build.find((step) => step.name === firstBuild)!;
    expect(build.indexOf(actions[0])).toBeLessThan(build.indexOf(compile));
    expect(build.indexOf(actions[1])).toBeGreaterThan(build.indexOf(compile));
    expect(actions[1].if).toContain("steps.compiler.outputs.restored != 'true'");
    if (platform === 'ios') {
      const handoff = build.findIndex((step) => step.run?.includes('gh workflow run ios-testflight-distribute.yml'));
      expect(handoff).toBeGreaterThan(build.indexOf(compile));
      expect(build.indexOf(actions[1])).toBeGreaterThan(handoff);
      expect(compile.run).toContain('COMPILATION_CACHE_CAS_PATH="$RUNNER_TEMP/native-compiler"');
      expect(
        build.find((step) => step.run?.includes('build-native-renderer.sh ios'))?.env?.BOARDSESH_IOS_DEVICE_ONLY,
      ).toBe('1');
    } else {
      // A failed restore and a cold save can both run before the Play upload.
      const transferMinutes = actions.reduce((total, step) => total + Number(step['timeout-minutes']), 0);
      expect(jobs[buildId]['timeout-minutes']).toBeGreaterThanOrEqual(60 + transferMinutes);
      expect(compile.run).toContain('-PreactNativeArchitectures=arm64-v8a');
      expect(build.find((step) => step.id === 'build_aab')?.run).not.toContain('reactNativeArchitectures');
    }
  });
});
