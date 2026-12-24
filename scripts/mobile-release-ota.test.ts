/// <reference types="node" />

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as guard from './lib/release-ota-guard.ts';
import * as sourceResolver from './lib/release-ota-source.ts';
import { determinePublication, run, seedCommit } from './mobile-release-ota.ts';
import { checkReleaseDiff, controlPaths, type GithubRead } from './lib/release-ota-guard.ts';
import {
  baseTag,
  createAnnotation,
  createReceipt,
  git,
  readBase,
  readReleaseRecord,
  type ReleaseRecord,
} from './lib/release-ota-record.ts';

const branch = 'release/ios/2.9.0';
const runtime = 'e'.repeat(40);
const first = { updateId: '3c07c389-94be-45d4-aff2-f5aecca4af2f', bundleHash: 'a'.repeat(43) };
const second = { updateId: '45d2f76b-94be-45d4-aff2-f5aecca4af2f', bundleHash: 'b'.repeat(43) };
const modulePath = 'packages/mobile/src/Queue.ts';
let directory: string;

function change(path: string, content: string) {
  const file = join(directory, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  git('-C', directory, 'add', '--', path);
}

function commit(...parents: string[]): string {
  return git(
    'commit-tree',
    git('write-tree'),
    ...parents.flatMap((parent) => ['-p', parent]),
    '-m',
    'test(mobile): patch',
  );
}

function fixture() {
  change('AGENTS.md', 'historical guidance');
  change('CLAUDE.md', 'historical guidance');
  change(
    '.github/workflows/mobile-ota-preview.yml',
    'on:\n  pull_request:\n    types: [opened, synchronize, reopened, closed]\n',
  );
  change(modulePath, 'store');
  const embedded = commit();
  change(modulePath, 'live');
  const source = commit(embedded);
  change(modulePath, 'next native');
  for (const path of controlPaths) {
    change(path, 'new tooling');
  }
  const main = commit(source);
  const seed = seedCommit(source, main, branch);
  git('read-tree', seed);
  return { embedded, source, main, seed };
}

describe('maintenance branch history', { timeout: 30_000 }, () => {
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'release-ota-test-'));
    vi.stubEnv('GIT_DIR', join(directory, '.git'));
    vi.stubEnv('GIT_WORK_TREE', directory);
    vi.stubEnv('GIT_INDEX_FILE', join(directory, '.git', 'index'));
    vi.stubEnv('GIT_AUTHOR_NAME', 'Test');
    vi.stubEnv('GIT_AUTHOR_EMAIL', 'test@example.com');
    vi.stubEnv('GIT_COMMITTER_NAME', 'Test');
    vi.stubEnv('GIT_COMMITTER_EMAIL', 'test@example.com');
    git('-C', directory, 'init', '-q');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(directory, { recursive: true, force: true });
  });

  it('starts from live JS, carries the requested backport and a subsequent release-only fix', () => {
    const { embedded, source, seed } = fixture();
    expect(git('rev-parse', `${seed}^`)).toBe(source);
    expect(git('show', `${seed}:${modulePath}`)).toBe('live');
    expect(git('show', `${seed}:AGENTS.md`)).toContain('historical guidance');
    expect(git('show', `${seed}:CLAUDE.md`)).toContain('maintenance runbook');
    expect(git('show', `${seed}:.github/workflows/mobile-ota-preview.yml`)).toBe(
      'on:\n  pull_request:\n    types: [closed]',
    );
    expect(git('show', `${seed}:.github/workflows/mobile-release-pr.yml`)).toBe('new tooling');
    expect(git('diff', '--name-only', source, seed).split('\n').sort()).toEqual([...controlPaths].sort());
    const base = {
      platform: 'ios' as const,
      version: '2.9.0',
      runtime,
      buildNumber: 4,
      anchorSha: embedded,
      sourceSha: source,
      branchSha: seed,
    };
    createAnnotation(baseTag('ios', '2.9.0'), seed, base);
    expect(readBase('ios', '2.9.0')).toEqual(base);
    expect(readBase('android', '2.9.0')).toBeNull();
    change('packages/shared/queue/src/order.ts', 'first fix');
    const shared = commit(seed);
    checkReleaseDiff(seed, seed, shared);
    const record: ReleaseRecord = {
      ...first,
      platform: 'ios',
      runtime,
      mergeSha: shared,
      sequence: 1,
      pr: 85,
      fixes: [shared],
      sourceSha: source,
    };
    createReceipt(record);
    expect(readReleaseRecord('ios', runtime)).toEqual(record);
    change(modulePath, 'release-only');
    const local = commit(shared);
    checkReleaseDiff(seed, shared, local);
    const next = { ...record, ...second, sequence: 2, mergeSha: local, pr: 90, fixes: [shared, local] };
    createReceipt(next);
    expect(readReleaseRecord('ios', runtime)).toEqual(next);
    expect(readReleaseRecord('android', runtime)).toBeNull();
    expect(git('show', `${local}:packages/shared/queue/src/order.ts`)).toBe('first fix');
    expect(git('show', `${local}:${modulePath}`)).toBe('release-only');
  });

  it('requires the latest sibling before merging, even with different tools and a squash merge', () => {
    const { source, seed, main } = fixture();
    change('.github/workflows/mobile-release-pr.yml', 'another date');
    const newerTools = commit(main);
    const sibling = seedCommit(source, newerTools, 'release/ios/2.9.1');
    git('read-tree', sibling);
    change('packages/mobile/src/Play.ts', 'sibling fix');
    const live = commit(sibling);
    git('read-tree', seed);
    change(modulePath, 'release-only');
    const stale = commit(seed);
    expect(() => checkReleaseDiff(seed, live, stale)).toThrow('latest live');
    change('packages/mobile/src/Play.ts', 'sibling fix');
    const combined = commit(stale, live);
    checkReleaseDiff(seed, live, combined);
    const squash = commit(seed);
    const compare: GithubRead = <T>(path: string) => {
      expect(path).toBe(`compare/${live}...${combined}?per_page=1`);
      return { merge_base_commit: { sha: live } } as T;
    };
    checkReleaseDiff(seed, live, squash, combined, compare);
    change('AGENTS.md', 'another date');
    expect(() => checkReleaseDiff(seed, live, commit(combined))).toThrow();
  });

  it('can repair a lost receipt after another merge without allowing a stale upload', async () => {
    const { seed, embedded, source, main } = fixture();
    const base = {
      platform: 'ios' as const,
      version: '2.9.0',
      runtime,
      buildNumber: 4,
      anchorSha: embedded,
      sourceSha: source,
      branchSha: seed,
    };
    createAnnotation(baseTag('ios', '2.9.0'), seed, base);
    change(modulePath, 'first fix');
    const merged = commit(seed);
    change(modulePath, 'second fix');
    const tip = commit(merged);
    git('update-ref', 'HEAD', main);
    git('update-ref', `refs/remotes/origin/${branch}`, tip);
    const env = {
      GITHUB_REF: 'refs/heads/main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_WORKFLOW_REF: 'boardsesh/boardsesh/.github/workflows/mobile-release-ota.yml@refs/heads/main',
      MAIN_SHA: main,
      RELEASE_BRANCH: branch,
      RUNTIME_VERSION: runtime,
      ANCHOR_SHA: embedded,
      BUILD_NUMBER: '4',
      SOURCE_SHA: merged,
      PR_NUMBER: '45',
      CANDIDATE_HASH: first.bundleHash,
      GITHUB_STEP_SUMMARY: '',
      GITHUB_OUTPUT: '',
    };
    for (const [name, content] of Object.entries(env)) {
      vi.stubEnv(name, content);
    }
    vi.spyOn(guard, 'requireProtection').mockImplementation(() => {});
    vi.spyOn(guard, 'requireCheckedMerge').mockReturnValue(merged);
    const tips = vi.spyOn(guard, 'requireLiveTip').mockImplementation((ref, expected) => {
      if (ref === branch && expected !== tip) {
        throw new Error('Release moved');
      }
    });
    const head = vi.spyOn(sourceResolver, 'readReleaseHead').mockResolvedValue(null);
    await expect(run('gate')).rejects.toThrow('Release moved');
    tips.mockClear();
    head.mockResolvedValue({ ...first, createdAt: '2026-12-10T00:00:00Z' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await run('prepare');
    await run('gate');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('(reconcile)'));
    expect(tips).toHaveBeenCalledExactlyOnceWith('main', main);
  });

  it('rejects native inputs and executable or linked app files', () => {
    const { seed } = fixture();
    change('packages/mobile/app.config.ts', 'native');
    expect(() => checkReleaseDiff(seed, seed, commit(seed))).toThrow('Outside');
    for (const mode of ['100755', '120000']) {
      git('read-tree', seed);
      const blob = git('rev-parse', `${seed}:${modulePath}`);
      git('update-index', '--add', '--cacheinfo', `${mode},${blob},packages/mobile/src/Test.ts`);
      expect(() => checkReleaseDiff(seed, seed, commit(seed))).toThrow('executable');
    }
  });
});

describe('retrying the exact reviewed update', () => {
  const mergeSha = '2'.repeat(40);
  const record: ReleaseRecord = {
    ...first,
    platform: 'ios',
    runtime,
    mergeSha: '1'.repeat(40),
    sequence: 1,
    pr: 85,
    fixes: [],
    sourceSha: '0'.repeat(40),
  };
  const gate = { record, current: first, candidateHash: second.bundleHash, mergeSha };
  it('publishes once and reconciles if the receipt push failed', () => {
    expect(determinePublication({ ...gate, record: null, current: null })).toBe('publish');
    expect(determinePublication(gate)).toBe('publish');
    expect(determinePublication({ ...gate, current: second })).toBe('reconcile');
    expect(determinePublication({ ...gate, current: second, record: { ...record, ...second, mergeSha } })).toBe(
      'complete',
    );
  });
  it('does not restore a superseded release or overwrite a moved control', () => {
    expect(() => determinePublication({ ...gate, current: second, mergeSha: record.mergeSha })).toThrow('superseded');
    for (const current of [null, { ...first, updateId: second.updateId }, { ...first, bundleHash: 'c'.repeat(43) }]) {
      expect(() => determinePublication({ ...gate, current })).toThrow('changed outside');
    }
  });
});
