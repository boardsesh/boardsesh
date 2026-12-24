/// <reference types="node" />

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as records from './lib/release-ota-record';
import {
  parseReleaseBranch,
  readReleaseHead,
  resolveDeployedSource,
  resolveReleaseAnchor,
} from './lib/release-ota-source';
import { assertMaintenanceRuntime, readApprovedTarget } from './mobile-release-ota-source';

const runtime = 'a'.repeat(40);
const prefix = runtime.slice(0, 12);
const anchorSha = 'b'.repeat(40);
const sourceSha = 'c'.repeat(40);
const stamp = `Native-Android-Fingerprint: ${runtime}`;
const releaseTag = `release/android-v2.9.0-${prefix}`;
const buildTag = `build-android-v2.9.0-2002144-${prefix}`;
const fingerprintTag = `fingerprint-android-${runtime}`;
const target = {
  branch: 'release/android/2.9.0',
  tags: [releaseTag, buildTag, fingerprintTag],
  tagCommit: () => anchorSha,
  commitMessage: () => stamp,
};
const updatesUrl = 'https://updates.boardsesh.com/manifest';

describe('maintenance branch and approved release identity', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['ios', 'android'])('parses the exact %s version branch', (platform) => {
    expect(parseReleaseBranch(`release/${platform}/2.9.0`)).toEqual({ platform, version: '2.9.0' });
  });

  it.each([
    'release/2.9.0',
    'release/ios-v2.9.0',
    'release/android/2.9.0/more',
    'release/ios/2.9',
    'release/ios/2.9.01',
    'release/web/2.9.0',
    'release/ios/2.9.0-beta',
    'release/android/2.9.*',
    'release/ios/2.9.0\n',
  ])('rejects malformed target %j', (branch) => expect(() => parseReleaseBranch(branch)).toThrow());

  it('resolves a missing stamp using a protected upload and fingerprint tag, including reused runtimes', () => {
    const sibling = `build-android-v2.9.1-2002191-${prefix}`;
    const tags = [...target.tags, sibling, `build-ios-v2.9.0-4-${prefix}`];
    expect(
      resolveReleaseAnchor({
        ...target,
        tags,
        commitMessage: () => 'A normal commit',
        tagCommit: (tag) => (tag === fingerprintTag || tag === sibling ? sourceSha : anchorSha),
      }),
    ).toMatchObject({ anchorSha, runtime, buildNumber: 2002144, affectedBuilds: [buildTag, sibling] });
    expect(resolveReleaseAnchor({ ...target, tags: [releaseTag, buildTag] }).runtime).toBe(runtime);
  });

  it('requires an exact approved upload to disambiguate multiple runtime anchors', () => {
    const tags = [...target.tags, 'release/android-v2.9.0-dddddddddddd', 'build-android-v2.9.0-3-dddddddddddd'];
    expect(() => resolveReleaseAnchor({ ...target, tags })).toThrow('BUILD_NUMBER');
    expect(resolveReleaseAnchor({ ...target, tags, buildNumber: 2002144 }).anchorTag).toBe(releaseTag);
    expect(() => resolveReleaseAnchor({ ...target, tags, buildNumber: 1 })).toThrow('unique');
    expect(() =>
      resolveReleaseAnchor({ ...target, tags: [...target.tags, `build-android-v2.9.0-3-${prefix}`] }),
    ).toThrow('exactly one');
  });

  it('requires Play evidence for the legacy uploads picked on Apple approval, even with a build number', () => {
    const uploads = [
      ['2.2.0', 2000568, 'dcfaf40631db'],
      ['2.2.1', 2000575, '3cb54065c4b7'],
      ['2.2.2', 2000587, '9ebca93545e8'],
      ['2.2.2', 2000652, '5721fdd105bc'],
      ['2.2.2', 2000659, '9c009489dfeb'],
      ['2.3.0', 2000814, '125ee4957b7a'],
      ['2.3.1', 2000824, '70c78454348f'],
    ] as const;
    const tags = uploads.flatMap(([version, number, fingerprint]) => [
      `release/android-v${version}-${fingerprint}`,
      `build-android-v${version}-${number}-${fingerprint}`,
    ]);
    for (const [version, buildNumber] of uploads) {
      const branch = `release/android/${version}`;
      expect(() => resolveReleaseAnchor({ ...target, branch, tags, buildNumber })).toThrow('Google Play');
      expect(() => resolveReleaseAnchor({ ...target, branch, tags })).toThrow('Google Play');
    }
    const independent = {
      ...target,
      branch: 'release/android/2.2.2',
      tags: [...tags, ...target.tags.map((tag) => tag.replace('2.9.0', '2.2.2'))],
      buildNumber: 2002144,
    };
    expect(resolveReleaseAnchor(independent).runtime).toBe(runtime);
  });

  it('recovers the protected build for target-only PR and publish checks with multiple approved uploads', () => {
    const tags = [...target.tags, 'release/android-v2.9.0-dddddddddddd', 'build-android-v2.9.0-3-dddddddddddd'];
    const base = vi.spyOn(records, 'readBase').mockReturnValue({
      platform: 'android',
      version: '2.9.0',
      buildNumber: 2002144,
      runtime,
      anchorSha,
      sourceSha,
      branchSha: sourceSha,
    });
    vi.spyOn(records, 'git').mockImplementation((command) => {
      if (command === 'tag') {
        return tags.join('\n');
      }
      if (command === 'show') {
        return stamp;
      }
      if (command === 'rev-parse') {
        return anchorSha;
      }
      throw new Error(`Unexpected git command: ${command}`);
    });
    expect(readApprovedTarget(target.branch)).toMatchObject({ buildNumber: 2002144, anchorTag: releaseTag });
    expect(base).toHaveBeenCalledWith('android', '2.9.0');
    base.mockReturnValue(null);
    expect(() => readApprovedTarget(target.branch)).toThrow('BUILD_NUMBER');
  });

  it('rejects tester builds, conflicting tags, duplicate stamps and unknown full fingerprints', () => {
    for (const bad of [
      { tags: [buildTag, fingerprintTag] },
      { tags: [releaseTag, fingerprintTag] },
      { tags: [releaseTag, buildTag], commitMessage: () => '' },
      { tags: [...target.tags, `fingerprint-android-${prefix}${'b'.repeat(28)}`] },
      { tagCommit: (tag: string) => (tag === buildTag ? sourceSha : anchorSha) },
      { commitMessage: () => `${stamp}\n${stamp}` },
      { commitMessage: () => `Native-Android-Fingerprint: ${sourceSha}` },
    ]) {
      expect(() => resolveReleaseAnchor({ ...target, ...bad })).toThrow();
    }
  });
});

describe('main runtime ownership', () => {
  const android = { platform: 'android', runtime } as const;
  const env = {
    ...process.env,
    EXPO_UPDATES_URL: updatesUrl,
    GH_TOKEN: 'test',
    GOOGLE_MAPS_API_KEY: 'test-android',
    EXPO_UPDATES_FINGERPRINT_OVERRIDE: '',
  };
  it('keeps all versions of an unchanged runtime on main and refuses flaky evidence', () => {
    expect(() => assertMaintenanceRuntime(android, env, () => runtime)).toThrow('main OTA');
    expect(() =>
      assertMaintenanceRuntime(android, env, vi.fn().mockReturnValueOnce(sourceSha).mockReturnValueOnce(runtime)),
    ).toThrow('unstable');
    expect(() => assertMaintenanceRuntime(android, { ...env, GOOGLE_MAPS_API_KEY: '' })).toThrow('MAPS');
    expect(() => assertMaintenanceRuntime(android, { ...env, EXPO_UPDATES_FINGERPRINT_OVERRIDE: runtime })).toThrow(
      'override',
    );
  });
  it('resolves with the correct map key on each platform and no workflow token', () => {
    for (const platform of ['ios', 'android'] as const) {
      const resolve = vi.fn((_name: string, environment: NodeJS.ProcessEnv) => {
        expect(environment.GOOGLE_MAPS_API_KEY).toBe(platform === 'android' ? 'test-android' : undefined);
        expect(environment.GH_TOKEN).toBeUndefined();
        return sourceSha;
      });
      assertMaintenanceRuntime({ platform, runtime }, env, resolve);
      expect(resolve).toHaveBeenCalledTimes(2);
    }
  });
});

const live = {
  updateId: '834136c9-3907-3902-9eff-837818504901',
  bundleHash: Buffer.alloc(32, 1).toString('base64url'),
  createdAt: '2026-12-20T21:39:58.000Z',
};
const manifest = {
  id: live.updateId,
  launchAsset: { hash: live.bundleHash },
  runtimeVersion: runtime,
  createdAt: live.createdAt,
  extra: { branch: 'production' },
};
const previous = { ...live, mergeSha: sourceSha };

describe('production source proof', () => {
  it('reads the public head for the selected platform and exact runtime', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(manifest));
    expect(await readReleaseHead('android', runtime, updatesUrl, fetchImpl)).toEqual(live);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({
      'expo-platform': 'android',
      'expo-runtime-version': runtime,
      'expo-channel-name': 'production',
      'xprem-branch': '',
    });
  });

  it('accepts only an explicit empty manifest as proof to start from the embedded source', async () => {
    const empty = await readReleaseHead('ios', runtime, updatesUrl, async () =>
      Response.json({ type: 'noUpdateAvailable' }),
    );
    await expect(resolveDeployedSource(anchorSha, empty, null, vi.fn())).resolves.toBe(anchorSha);
    await expect(resolveDeployedSource(anchorSha, empty, previous, vi.fn())).rejects.toThrow('missing update');
    for (const response of [
      { type: 'rollBackToEmbedded' },
      {},
      { ...manifest, runtimeVersion: sourceSha },
      { ...manifest, id: 'X' },
      { ...manifest, launchAsset: { hash: 'X' } },
      { ...manifest, extra: { branch: 'pr-4' } },
    ]) {
      await expect(readReleaseHead('ios', runtime, updatesUrl, async () => Response.json(response))).rejects.toThrow();
    }
  });

  it('keeps the last release merge as the next base and requires fresh proof if the live identity changes', async () => {
    const lookup = vi.fn(async () => 'd'.repeat(40));
    await expect(resolveDeployedSource(anchorSha, live, previous, lookup)).resolves.toBe(sourceSha);
    expect(lookup).not.toHaveBeenCalled();
    for (const record of [null, { ...previous, updateId: 'changed' }, { ...previous, bundleHash: 'changed' }]) {
      await expect(resolveDeployedSource(anchorSha, live, record, lookup)).resolves.toBe('d'.repeat(40));
    }
    expect(lookup).toHaveBeenCalledTimes(3);
    await expect(
      resolveDeployedSource(anchorSha, live, null, async () => {
        throw new Error('No proof');
      }),
    ).rejects.toThrow('No proof');
  });
});
