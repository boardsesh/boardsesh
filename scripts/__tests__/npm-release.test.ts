import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { latestVersion, mcpName, mergedChange, planReleases, releasePaths, type Change } from '../lib/npm-release';
import { publishMissing, verifyRelease } from '../publish-npm.mts';

const core = '@boardsesh/ble-core';
const aurora = '@boardsesh/aurora-ble-protocol';
const kilter = '@boardsesh/kilter-ble-protocol';
const specs = [
  { name: kilter, initial: '1.0.0', dependencies: [core, aurora] },
  { name: aurora, initial: '1.0.0', dependencies: [core] },
  { name: core, initial: '1.0.0', dependencies: [] },
  { name: mcpName, initial: '0.2.0', dependencies: [] },
];
const previous = Object.fromEntries(specs.map((spec) => [spec.name, spec.initial]));
const plan = (changes: Record<string, Change[]>) => planReleases('abc', specs, previous, changes);

describe('independent npm releases', () => {
  it('starts after the historic MCP prerelease and ignores unrelated tags', () => {
    expect(latestVersion(specs[3], ['mcp-v0.1.0', 'mcp-v0.2.0-beta.1', 'v2.1.0'])).toBeUndefined();
    expect(latestVersion(specs[2], ['npm/ble-core/v1.9.0', 'npm/ble-core/v1.10.0', 'npm/ble-core/vbad'])).toBe(
      '1.10.0',
    );
    expect(planReleases('abc', specs, {}, {}).releases.map((release) => release.tag)).toEqual([
      'npm/ble-core/v1.0.0',
      'npm/aurora-ble-protocol/v1.0.0',
      'npm/kilter-ble-protocol/v1.0.0',
      'mcp-v0.2.0',
    ]);
  });
  it('does nothing on a rerun or internal-only changes', () => {
    expect(plan({}).releases).toEqual([]);
    expect(
      plan({
        [mcpName]: ['test', 'docs', 'build', 'chore', 'ci', 'refactor', 'style'].map((type) => ({
          title: type + ': maintenance',
        })),
      }).releases,
    ).toEqual([]);
  });
  it('uses changed files despite unrelated scope, with one note per PR for rebased commits', () => {
    const fix = { title: 'fix(mobile): recover a connection', number: 123 };
    expect(plan({ [kilter]: [fix, fix] }).releases).toEqual([
      { name: kilter, version: '1.0.1', tag: 'npm/kilter-ble-protocol/v1.0.1', notes: [fix.title + ' (#123)'] },
    ]);
  });
  it('applies the highest bump per package independently', () => {
    const changes = plan({
      [core]: [{ title: 'perf: fewer allocations' }, { title: 'feat: add helper' }],
      [mcpName]: [{ title: 'revert: undo a regression' }],
    });
    expect(changes.versions).toEqual({ ...previous, [core]: '1.1.0', [mcpName]: '0.2.1' });
    expect(changes.releases.map((release) => release.name)).toEqual([core, mcpName]);
  });
  it.each([{ title: 'feat!: drop a type' }, { title: 'fix: rename', body: 'BREAKING CHANGE: migrate to v2' }])(
    'propagates breaking public types in dependency order',
    (change) => {
      const changes = plan({ [core]: [change] });
      expect(changes.releases.map((release) => [release.name, release.version])).toEqual([
        [core, '2.0.0'],
        [aurora, '2.0.0'],
        [kilter, '2.0.0'],
      ]);
      expect(plan({ [aurora]: [change] }).versions).toEqual({ ...previous, [aurora]: '2.0.0', [kilter]: '2.0.0' });
    },
  );
  it('rejects unpublishable dependencies', () => {
    expect(() => planReleases('abc', [specs[0]], {}, {})).toThrow('Unknown');
    expect(() => planReleases('abc', [{ ...specs[0], dependencies: [kilter] }], {}, {})).toThrow('circular');
  });
  it('tracks the bundled API, migrations and WLED payload, excluding tests', () => {
    expect(releasePaths(mcpName)).toEqual(
      expect.arrayContaining([
        'packages/mcp/drizzle',
        'packages/shared/public-api/src',
        ':(exclude,glob)**/__tests__/**',
      ]),
    );
    expect(releasePaths('@boardsesh/wled-ble-protocol')).toContain(
      'packages/shared/wled-ble-protocol/test-vectors.json',
    );
    expect(releasePaths(kilter)).not.toContain('packages/shared/public-api/src');
  });
  it('prefers the PR merged to main, falling back to a direct commit', () => {
    const fallback = { title: 'fix: direct' };
    const pull = {
      title: 'feat: merged',
      number: 21,
      body: 'details',
      baseRefName: 'main',
      lastEditedAt: null,
      timelineItems: { nodes: [], pageInfo: { hasNextPage: false } },
      mergedAt: '2026-01-01',
      mergeCommit: { oid: 'def' },
    };
    const renamed = {
      ...pull,
      lastEditedAt: '2026-01-02',
      body: 'BREAKING CHANGE: after merge',
      timelineItems: { ...pull.timelineItems, nodes: [{ createdAt: '2026-01-02', previousTitle: 'fix: at merge' }] },
    };
    expect(mergedChange('abc', [renamed], fallback)).toEqual({ number: 21, title: 'fix: at merge', body: undefined });
    expect(mergedChange('abc', [], fallback)).toEqual(fallback);
    expect(mergedChange('abc', [{ ...pull, baseRefName: 'other' }], fallback)).toEqual(fallback);
    expect(mergedChange('abc', [pull], fallback).number).toBe(21);
    expect(mergedChange('abc', [pull, { ...pull, number: 33, mergeCommit: { oid: 'abc' } }], fallback).number).toBe(33);
  });
});

describe('publisher', () => {
  const artifacts = planReleases('abc', specs, {}, {}).releases.map((release) => ({
    ...release,
    archive: 'file',
    integrity: 'hash',
  }));
  it('rejects unrelated or malformed releases before reading files', () => {
    expect(() => verifyRelease({ ...artifacts[0], name: '@boardsesh/web' }, '.')).toThrow('Unexpected');
    expect(() => verifyRelease({ ...artifacts[0], tag: 'main' }, '.')).toThrow('Unexpected');
  });
  it('resumes a partial publish in order, skipping byte-identical archives', async () => {
    const available = new Set([core]);
    const publish = vi.fn(({ name }: { name: string }) => available.add(name));
    await publishMissing(artifacts, async (artifact) => available.has(artifact.name), publish);
    await publishMissing(artifacts, async (artifact) => available.has(artifact.name), publish);
    expect(publish.mock.calls.map(([artifact]) => artifact.name)).toEqual([aurora, kilter, mcpName]);
  });
  it('stops on a registry conflict before writing any packages', async () => {
    const publish = vi.fn();
    await expect(
      publishMissing(
        artifacts,
        async (artifact) => {
          if (artifact.name === mcpName) {
            throw new Error('checksum mismatch');
          }
          return false;
        },
        publish,
      ),
    ).rejects.toThrow('checksum mismatch');
    expect(publish).not.toHaveBeenCalled();
  });
  it('limits write access to the gated main push job after installed-package checks', () => {
    const workflow = parse(readFileSync('.github/workflows/local-mcp.yml', 'utf8'));
    const release = workflow.jobs.release;
    expect(workflow.permissions).toEqual({ contents: 'read', 'pull-requests': 'read' });
    expect(release.permissions).toEqual({ contents: 'write', 'id-token': 'write' });
    expect(release.needs).toEqual(['package', 'desktop-install', 'windows-security']);
    expect(release.if).toContain("github.event_name == 'push'");
    expect(release.if).toContain("github.ref == 'refs/heads/main'");
    expect(release.if).toContain("github.repository == 'boardsesh/boardsesh'");
    expect(release.if).toContain("vars.NPM_PUBLISH_ENABLED == 'true'");
    expect(workflow.jobs['desktop-install'].strategy.matrix.os).toEqual([
      'ubuntu-latest',
      'macos-latest',
      'windows-latest',
    ]);
  });
});
