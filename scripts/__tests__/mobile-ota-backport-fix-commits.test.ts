/// <reference types="node" />

// Execute the production backport's real validation and apply steps against a
// scratch repository with reviewed main history and an unreviewed branch.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
const workflow = parse(
  readFileSync(resolve(import.meta.dirname, '../../.github/workflows/mobile-ota-backport.yml'), 'utf8'),
) as { jobs: Record<string, { steps: Step[] }> };
const steps = workflow.jobs.backport.steps;
function script(name: string): string {
  const step = steps.find((candidate) => candidate.name === name);
  if (!step?.run) {
    throw new Error(`Missing backport step ${name}`);
  }
  return step.run;
}
const anchorStep = script('Locate the release anchor and prepare the hotfix tree');
const applyStep = script('Apply reviewed fix commits to the verified source');
const approvedRuntime = `abcdef123456${'1'.repeat(28)}`;

const gitEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
};

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  }
  return result.stdout.trim();
}

let root = '';
let runner = '';
let fixOnMain = '';
let unreviewed = '';
let approvedAnchor = '';
let deployedSource = '';
let beforeAnchor = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'backport-fix-commits-'));
  const origin = join(root, 'origin.git');
  const author = join(root, 'author');
  runner = join(root, 'runner');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, author);
  writeFileSync(join(author, 'app.ts'), 'before release\n');
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', 'before release');
  beforeAnchor = git(author, 'rev-parse', 'HEAD');
  writeFileSync(join(author, 'app.ts'), 'base\n');
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', `release\n\nNative-iOS-Fingerprint: ${approvedRuntime}`);
  approvedAnchor = git(author, 'rev-parse', 'HEAD');
  git(author, 'tag', 'release/ios-v1.0.0-abcdef123456');
  git(author, 'tag', 'release/ios-v1.0.1-abcdef123456', beforeAnchor);
  writeFileSync(join(author, 'feature.ts'), 'already deployed feature\n');
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', 'deployed OTA source');
  deployedSource = git(author, 'rev-parse', 'HEAD');
  writeFileSync(join(author, 'fix.ts'), 'reviewed fix\n');
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', 'fix');
  fixOnMain = git(author, 'rev-parse', 'HEAD');
  git(author, 'push', '-q', 'origin', 'main', '--tags');
  git(author, 'checkout', '-qb', 'unreviewed', approvedAnchor);
  writeFileSync(join(author, 'evil.ts'), 'unreviewed\n');
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', 'unreviewed');
  unreviewed = git(author, 'rev-parse', 'HEAD');
  git(author, 'commit', '--allow-empty', '-qm', 'malformed release\n\nNative-iOS-Fingerprint:not-a-hash');
  git(author, 'tag', 'release/ios-v1.0.2-abcdef123456');
  git(
    author,
    'commit',
    '--allow-empty',
    '-qm',
    `duplicate release\n\nNative-iOS-Fingerprint: ${approvedRuntime}\nNative-iOS-Fingerprint:bad`,
  );
  git(author, 'tag', 'release/ios-v1.0.3-abcdef123456');
  git(author, 'push', '-q', 'origin', 'unreviewed', '--tags');
  git(root, 'clone', '-q', origin, runner);
  git(runner, 'fetch', '-q', '--tags', 'origin');
});

afterAll(() => {
  if (root) {
    rmSync(root, { recursive: true, force: true });
  }
});

function runStep(fixCommits: string, sourceSha = '', apply = true, version = '1.0.0') {
  git(runner, 'checkout', '-q', '--detach', 'origin/main');
  const output = join(root, `output-${Math.random().toString(36).slice(2)}`);
  writeFileSync(output, '');
  const environment = {
    ...gitEnv,
    VERSION: version,
    PLATFORM: 'ios',
    FIX_COMMITS: fixCommits,
    SOURCE_SHA: sourceSha,
    CONFIRM_ANDROID_SHIPPED: 'false',
    GITHUB_OUTPUT: output,
    GITHUB_RUN_ID: String(Date.now()),
  };
  const validation = spawnSync('bash', ['-c', anchorStep], { cwd: runner, encoding: 'utf8', env: environment });
  if (validation.status !== 0 || !apply) {
    return validation;
  }
  const resolvedFixes = readFileSync(output, 'utf8').match(/^fix_commits=(.+)$/m)?.[1];
  const applied = spawnSync('bash', ['-c', applyStep], {
    cwd: runner,
    encoding: 'utf8',
    // Mirrors the step's env block, which always sets OMIT_DOCS.
    env: { ...environment, FIX_COMMITS: resolvedFixes ?? '', OMIT_DOCS: 'false' },
  });
  return { ...applied, stdout: validation.stdout + applied.stdout, stderr: validation.stderr + applied.stderr };
}

describe('backport fix commits and deployed source', () => {
  it('keeps the approved anchor as the default and applies a reviewed main fix', () => {
    const baseline = runStep(fixOnMain.slice(0, 12), '', false);
    expect(baseline.status, baseline.stdout + baseline.stderr).toBe(0);
    expect(git(runner, 'rev-parse', 'HEAD')).toBe(approvedAnchor);
    const result = runStep(fixOnMain.slice(0, 12));
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(runner, 'fix.ts'), 'utf8')).toBe('reviewed fix\n');
  });

  it('preserves newer deployed features when applying the fix to a compatible selected source', () => {
    const baseline = runStep(fixOnMain, deployedSource, false);
    expect(baseline.status, baseline.stdout + baseline.stderr).toBe(0);
    expect(git(runner, 'rev-parse', 'HEAD')).toBe(deployedSource);
    const result = runStep(fixOnMain, deployedSource);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(readFileSync(join(runner, 'feature.ts'), 'utf8')).toBe('already deployed feature\n');
    expect(readFileSync(join(runner, 'fix.ts'), 'utf8')).toBe('reviewed fix\n');
  });

  it('retains the default legacy-anchor path without a full fingerprint trailer', () => {
    const result = runStep(fixOnMain, '', false, '1.0.1');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(git(runner, 'rev-parse', 'HEAD')).toBe(beforeAnchor);
  });

  it('requires the full anchor fingerprint record when selecting a deployed source', () => {
    const result = runStep(fixOnMain, deployedSource, false, '1.0.1');
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('Selected source requires exactly one full Native-iOS-Fingerprint');
  });

  it.each(['1.0.2', '1.0.3'])('refuses present malformed or duplicate anchor trailers (%s)', (version) => {
    const result = runStep(fixOnMain, '', false, version);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('requires exactly one full Native-iOS-Fingerprint');
  });

  it('refuses a fix that only exists on another branch', () => {
    const result = runStep(`${fixOnMain} ${unreviewed}`);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain(`${unreviewed} is not on main`);
  });

  it('refuses an unknown fix SHA', () => {
    const result = runStep('deadbeefdeadbeef');
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('is not a single known commit');
  });

  it.each(['main', 'HEAD', '-n', 'abc1234', 'f'.repeat(41)])(
    'requires an immutable full source SHA (%s)',
    (sourceSha) => {
      const result = runStep(fixOnMain, sourceSha);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('source_sha must be a full 40-character commit SHA');
    },
  );

  it('refuses an unknown full source SHA', () => {
    const result = runStep(fixOnMain, 'deadbeef'.repeat(5));
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('source_sha is not a known commit');
  });

  it('refuses a source outside reviewed main history', () => {
    const result = runStep(fixOnMain, unreviewed);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('source_sha must already be on main');
  });

  it('refuses reviewed source older than the approved release anchor', () => {
    const result = runStep(fixOnMain, beforeAnchor);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('source_sha must descend from the approved release anchor');
  });
});

describe('full approved runtime checks', () => {
  it('does not install newer main packages before selecting the frozen source', () => {
    const setup = steps.find((step) => step.uses?.startsWith('voidzero-dev/setup-vp@'));
    const anchorPosition = steps.findIndex(
      (step) => step.name === 'Locate the release anchor and prepare the hotfix tree',
    );
    expect(setup?.with?.['run-install']).toBe(false);
    expect(steps.indexOf(setup!)).toBeLessThan(anchorPosition);
    expect(steps.slice(0, anchorPosition).some((step) => /\bvp install\b/.test(step.run ?? ''))).toBe(false);
    expect(steps.findIndex((step) => step.name === 'Install baseline Node.js dependencies')).toBeGreaterThan(
      anchorPosition,
    );
  });

  function resolveFingerprint(
    stepName: string,
    runtime = approvedRuntime,
    override = '',
    expectedRuntime = approvedRuntime,
  ) {
    const directory = mkdtempSync(join(tmpdir(), 'backport-runtime-'));
    try {
      mkdirSync(join(directory, 'packages/mobile'), { recursive: true });
      mkdirSync(join(directory, 'bin'));
      writeFileSync(join(directory, 'bin/vp'), '#!/bin/sh\nprintf \'{"runtimeVersion":"%s"}\\n\' "$MOCK_RUNTIME"\n', {
        mode: 0o755,
      });
      return spawnSync('bash', ['-c', script(stepName)], {
        cwd: directory,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${join(directory, 'bin')}:${process.env.PATH}`,
          PLATFORM: 'ios',
          EXPECTED_RUNTIME: expectedRuntime,
          EXPECTED_SHORTFP: approvedRuntime.slice(0, 12),
          MOCK_RUNTIME: runtime,
          EXPO_UPDATES_FINGERPRINT_OVERRIDE: override,
          GITHUB_OUTPUT: '/dev/null',
        },
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it.each([
    'Resolve baseline fingerprint before applying the fix',
    'Resolve fingerprint and verify it matches the approved anchor',
  ])('requires the entire approved runtime in %s', (stepName) => {
    const accepted = resolveFingerprint(stepName);
    expect(accepted.status, accepted.stdout + accepted.stderr).toBe(0);
    const samePrefix = resolveFingerprint(stepName, `${approvedRuntime.slice(0, 12)}${'2'.repeat(28)}`);
    expect(samePrefix.status).not.toBe(0);
    expect(samePrefix.stdout).toContain('differs from approved anchor');
    expect(resolveFingerprint(stepName, 'unknown').status).not.toBe(0);
    expect(resolveFingerprint(stepName, approvedRuntime, approvedRuntime).status).not.toBe(0);
  });

  it('resolves a legacy anchor full hash only when its original tag prefix matches', () => {
    const baselineStep = 'Resolve baseline fingerprint before applying the fix';
    expect(resolveFingerprint(baselineStep, approvedRuntime, '', '').status).toBe(0);
    expect(resolveFingerprint(baselineStep, 'f'.repeat(40), '', '').status).not.toBe(0);
  });

  it('proves the source before any fix or tooling changes, then rechecks the final installed candidate', () => {
    const names = steps.map((step) => step.name);
    const baseline = names.indexOf('Resolve baseline fingerprint before applying the fix');
    const apply = names.indexOf('Apply reviewed fix commits to the verified source');
    const overlay = names.indexOf('Overlay trusted OTA publish tooling');
    const final = names.indexOf('Resolve fingerprint and verify it matches the approved anchor');
    expect(
      steps.find((step) => step.name === 'Publish OTA to the approved release')?.env?.OTA_EXPECT_RUNTIME_VERSION,
    ).toBe('${{ steps.fingerprint.outputs.runtime_version }}');
    expect(names.indexOf('Install baseline Node.js dependencies')).toBeLessThan(baseline);
    expect(names.indexOf('Write .env for Expo build-time inlining')).toBeLessThan(baseline);
    expect(baseline).toBeLessThan(apply);
    expect(apply).toBeLessThan(overlay);
    expect(overlay).toBeLessThan(names.indexOf('Install Node.js dependencies (workspace root)'));
    expect(names.indexOf('Install Node.js dependencies (workspace root)')).toBeLessThan(final);
    for (const name of [
      'Resolve baseline fingerprint before applying the fix',
      'Resolve fingerprint and verify it matches the approved anchor',
    ]) {
      const step = steps.find((entry) => entry.name === name);
      expect(step?.env?.EXPECTED_RUNTIME).toBe(
        name.startsWith('Resolve baseline')
          ? '${{ steps.anchor.outputs.expected_runtime }}'
          : '${{ steps.baseline_fingerprint.outputs.runtime_version }}',
      );
    }
  });
});
