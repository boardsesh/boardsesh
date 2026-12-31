/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Only pure exports: importing the module must not (and does not) spawn gh/git.
import {
  DEV_APK_FRESHNESS_PATHS,
  devApkFreshness,
  formatApkOutputs,
  androidApkAbi,
  androidGradleArguments,
  apkListingHasAbi,
  localApkCacheKey,
  parseApkAbi,
  ensureAndroidApk,
  resolveAndroidApk,
  type GitRunner,
} from '../mobile-android-apk';
import { hostEmulatorAbi } from '../lib/android-sdk';
import { runCapture } from '../lib/exec';

vi.mock('../lib/exec', () => ({
  commandExists: vi.fn(() => false),
  runCapture: vi.fn(() => ({ status: 0, stdout: '', stderr: '' })),
  runInherit: vi.fn(() => {
    throw new Error('ABI archive tests must not build or install');
  }),
}));
const temporaryRoots: string[] = [];
afterEach(() => {
  vi.clearAllMocks();
  temporaryRoots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
});

const HEAD = 'a'.repeat(40);
const TAG_COMMIT = 'b'.repeat(40);

// Spelled out rather than derived from the export, so dropping a path fails both
// this list AND the `git diff` invocation below — a self-referential assertion
// would happily agree with a shortened list.
const EXPECTED_FRESHNESS_PATHS = [
  'package.json',
  'packages/mobile/package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'packages/mobile/app.config.ts',
  'packages/mobile/fingerprint.config.js',
  'packages/mobile/plugins',
  'packages/mobile/modules',
  'packages/mobile/locales',
  'packages/mobile/eas.json',
  'packages/mobile/assets',
  'packages/mobile/dev-assets',
  'packages/mobile/targets',
  'patches',
];

interface GitCall {
  args: string[];
}

/**
 * Fake git: answers by subcommand, records every call. `status` values mirror
 * git's own contract — `diff --quiet` exits 1 on differences, `cat-file -e` and
 * `merge-base --is-ancestor` exit non-zero on "no".
 */
function fakeGit(
  answers: {
    catFile?: number[];
    fetch?: number;
    isAncestor?: number;
    diff?: number;
  },
  calls: GitCall[] = [],
): GitRunner {
  const catFileAnswers = [...(answers.catFile ?? [0])];
  return (args: string[]) => {
    calls.push({ args });
    const status = (() => {
      if (args[0] === 'cat-file') {
        return catFileAnswers.shift() ?? 1;
      }
      if (args[0] === 'fetch') {
        return answers.fetch ?? 0;
      }
      if (args[0] === 'merge-base') {
        return answers.isAncestor ?? 0;
      }
      if (args[0] === 'diff') {
        return answers.diff ?? 0;
      }
      return 1;
    })();
    return { status, stdout: '' };
  };
}

describe('devApkFreshness', () => {
  it('is fresh when the release commit is an ancestor with no native-input diff', () => {
    expect(devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [0], isAncestor: 0, diff: 0 }))).toEqual({
      fresh: true,
    });
  });

  it('compares native trees even when the release is not in this history', () => {
    const calls: GitCall[] = [];
    expect(devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [0], isAncestor: 1 }, calls))).toEqual({
      fresh: true,
    });

    // Pins the argument ORDER: `merge-base --is-ancestor <tagCommit> <headSha>`
    // asks "is the release commit an ancestor of HEAD?" — swapped, it silently
    // asks the opposite question and this test would stay green.
    const mergeBaseCall = calls.find((call) => call.args[0] === 'merge-base');
    expect(mergeBaseCall?.args).toEqual(['merge-base', '--is-ancestor', TAG_COMMIT, HEAD]);
  });

  it('reports native-inputs-changed when git diff exits 1', () => {
    expect(devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [0], isAncestor: 0, diff: 1 }), () => false)).toEqual({
      fresh: false,
      reason: 'native-inputs-changed',
    });
  });

  it('reuses an APK when version or lockfile edits keep the same fingerprint', () => {
    expect(devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ diff: 1 }), () => true)).toEqual({ fresh: true });
  });

  it('reports unknown when git diff fails outright (not a 0/1 answer)', () => {
    expect(devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [0], isAncestor: 0, diff: 128 }))).toEqual({
      fresh: false,
      reason: 'unknown',
    });
  });

  it('fetches a missing release commit once, then answers on the re-check', () => {
    const calls: GitCall[] = [];
    // Missing, then present after the fetch.
    const verdict = devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [1, 0], isAncestor: 0, diff: 0 }, calls));

    expect(verdict).toEqual({ fresh: true });
    expect(calls.map((call) => call.args[0])).toEqual(['cat-file', 'fetch', 'cat-file', 'merge-base', 'diff']);
    expect(calls[1].args).toEqual(['fetch', '--quiet', 'origin', TAG_COMMIT]);
  });

  it('is unknown when the release commit is still missing after the fetch', () => {
    const calls: GitCall[] = [];
    const verdict = devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [1, 1], fetch: 128 }, calls));

    expect(verdict).toEqual({ fresh: false, reason: 'unknown' });
    // No ancestry/diff question is asked against a commit we don't have.
    expect(calls.map((call) => call.args[0])).toEqual(['cat-file', 'fetch', 'cat-file']);
  });

  // A native change publishes a fresh rn-android-dev-* release on main, so a workflow pinned to an older commit (e.g. a `workflow_run.head_sha`
  // from 30-50 minutes earlier) often finds the newest release is a DESCENDANT
  // of HEAD rather than an ancestor. These three cover that reversed direction.
  // Distinct from `fakeGit`: the two merge-base calls ask opposite questions and
  // must get opposite answers, which `fakeGit`'s single `isAncestor` knob can't
  // express.
  function directionalGit(
    answers: { tagAncestorOfHead: number; headAncestorOfTag: number; diff?: number },
    calls: GitCall[] = [],
  ): GitRunner {
    return (args: string[]) => {
      calls.push({ args });
      if (args[0] === 'cat-file') {
        return { status: 0, stdout: '' };
      }
      if (args[0] === 'merge-base') {
        const isTagFirst = args[2] === TAG_COMMIT && args[3] === HEAD;
        return { status: isTagFirst ? answers.tagAncestorOfHead : answers.headAncestorOfTag, stdout: '' };
      }
      if (args[0] === 'diff') {
        return { status: answers.diff ?? 0, stdout: '' };
      }
      return { status: 1, stdout: '' };
    };
  }

  it('is fresh with newer-release-same-native-inputs when HEAD is an ancestor of a newer release with no native diff', () => {
    const calls: GitCall[] = [];
    const verdict = devApkFreshness(
      HEAD,
      TAG_COMMIT,
      directionalGit({ tagAncestorOfHead: 1, headAncestorOfTag: 0, diff: 0 }, calls),
    );

    expect(verdict).toEqual({ fresh: true, reason: 'newer-release-same-native-inputs' });

    const mergeBaseCalls = calls.filter((call) => call.args[0] === 'merge-base');
    expect(mergeBaseCalls.map((call) => call.args)).toEqual([
      ['merge-base', '--is-ancestor', TAG_COMMIT, HEAD],
      ['merge-base', '--is-ancestor', HEAD, TAG_COMMIT],
    ]);
    const diffCall = calls.find((call) => call.args[0] === 'diff');
    expect(diffCall?.args.slice(0, 4)).toEqual(['diff', '--quiet', HEAD, TAG_COMMIT]);
  });

  it('is stale (native-inputs-changed) when HEAD is an ancestor of a newer release but native inputs differ', () => {
    const verdict = devApkFreshness(
      HEAD,
      TAG_COMMIT,
      directionalGit({ tagAncestorOfHead: 1, headAncestorOfTag: 0, diff: 1 }),
      () => false,
    );

    expect(verdict).toEqual({ fresh: false, reason: 'native-inputs-changed' });
  });

  it('can reuse identical native inputs when the release and HEAD have diverged', () => {
    const verdict = devApkFreshness(HEAD, TAG_COMMIT, directionalGit({ tagAncestorOfHead: 1, headAncestorOfTag: 1 }));

    expect(verdict).toEqual({ fresh: true });
  });

  it('diffs every freshness path (a dropped path would silently pass a stale APK)', () => {
    const calls: GitCall[] = [];
    devApkFreshness(HEAD, TAG_COMMIT, fakeGit({ catFile: [0], isAncestor: 0, diff: 0 }, calls));

    const diffCall = calls.find((call) => call.args[0] === 'diff');
    expect(diffCall).toBeDefined();
    const pathArgs = diffCall!.args.slice(diffCall!.args.indexOf('--') + 1);
    expect(pathArgs).toEqual(EXPECTED_FRESHNESS_PATHS);
    expect(diffCall!.args.slice(0, 4)).toEqual(['diff', '--quiet', TAG_COMMIT, HEAD]);
  });
});

describe('DEV_APK_FRESHNESS_PATHS', () => {
  it('covers native candidate inputs including dependency resolution', () => {
    expect([...DEV_APK_FRESHNESS_PATHS]).toEqual(EXPECTED_FRESHNESS_PATHS);
  });
});

describe('formatApkOutputs', () => {
  it('writes the two GITHUB_OUTPUT lines, newline-terminated', () => {
    expect(formatApkOutputs({ apkPath: '/cache/boardsesh-dev-android.apk', source: 'release:rn-android-dev-42' })).toBe(
      'apk_path=/cache/boardsesh-dev-android.apk\napk_source=release:rn-android-dev-42\n',
    );
    expect(formatApkOutputs({ apkPath: '/cache/app-debug.apk', source: 'local-build' })).toBe(
      'apk_path=/cache/app-debug.apk\napk_source=local-build\n',
    );
  });
});

describe('physical and emulator APK architecture', () => {
  it('keeps the x86_64 default and requires an explicit supported physical ABI', () => {
    expect(parseApkAbi([])).toBe('x86_64');
    expect(androidApkAbi()).toBe('x86_64');
    expect(parseApkAbi(['--require-fresh', '--abi', 'arm64-v8a'])).toBe('arm64-v8a');
    expect(parseApkAbi(['--abi=arm64-v8a'])).toBe('arm64-v8a');
    expect(parseApkAbi(['--abi=x86_64'])).toBe('x86_64');
    expect(() => parseApkAbi(['--abi'])).toThrow('requires');
    expect(() => parseApkAbi(['--abi='])).toThrow('requires');
    expect(() => parseApkAbi(['--abi', '--require-fresh'])).toThrow('requires');
    expect(() => parseApkAbi(['--abi', 'armeabi-v7a'])).toThrow('must be');
    expect(() => parseApkAbi(['--abi=armeabi-v7a'])).toThrow('must be');
  });

  it.each(['x86_64', 'arm64-v8a'] as const)(
    'selects %s for both React Native compilation and packaged libraries',
    (abi) => {
      const argumentsList = androidGradleArguments(abi);
      expect(argumentsList).toContain(`-PreactNativeArchitectures=${abi}`);
      expect(argumentsList).toContain(`-PboardseshAbiFilters=${abi}`);
      expect(argumentsList[0]).toBe('assembleDebug');
    },
  );

  it('keeps local APK cache keys separate for the same native sources', () => {
    expect(localApkCacheKey('same-native-hash', 'arm64-v8a')).not.toBe(localApkCacheKey('same-native-hash', 'x86_64'));
    expect(localApkCacheKey('same-native-hash', 'arm64-v8a')).toContain('arm64-v8a');
  });

  it('requires a real native library entry rather than an asset path or empty ABI directory', () => {
    expect(apkListingHasAbi('lib/arm64-v8a/libreactnative.so\nlib/x86_64/libreactnative.so\n', 'arm64-v8a')).toBe(true);
    expect(
      apkListingHasAbi('assets/lib/arm64-v8a/libfake.so\nlib/arm64-v8a/\nlib/x86_64/libreactnative.so\n', 'arm64-v8a'),
    ).toBe(false);
  });

  it('checks an explicit APK against the requested ABI before returning it', () => {
    const root = mkdtempSync(join(tmpdir(), 'boardsesh-apk-abi-test-'));
    temporaryRoots.push(root);
    const filename = join(root, 'explicit.apk');
    writeFileSync(filename, 'archive fixture handled by unzip stub');
    vi.mocked(runCapture).mockReturnValue({ status: 0, stdout: 'lib/arm64-v8a/libreactnative.so\n', stderr: '' });
    expect(resolveAndroidApk({ appPath: filename, abi: 'arm64-v8a' })).toEqual({
      apkPath: filename,
      source: 'app-path',
    });
    expect(runCapture).toHaveBeenCalledWith('unzip', ['-Z1', filename]);
    expect(() => resolveAndroidApk({ appPath: filename })).toThrow('no x86_64');
  });

  it("asks for this host's emulator ABI when an emulator script resolves its APK", () => {
    const root = mkdtempSync(join(tmpdir(), 'boardsesh-apk-host-abi-test-'));
    temporaryRoots.push(root);
    const filename = join(root, 'explicit.apk');
    writeFileSync(filename, 'archive fixture handled by unzip stub');
    const hostAbi = hostEmulatorAbi();
    const otherAbi = hostAbi === 'x86_64' ? 'arm64-v8a' : 'x86_64';
    vi.mocked(runCapture).mockReturnValue({ status: 0, stdout: `lib/${hostAbi}/libreactnative.so\n`, stderr: '' });
    expect(ensureAndroidApk({ appPath: filename })).toBe(filename);
    expect(() => ensureAndroidApk({ appPath: filename, abi: otherAbi })).toThrow(`no ${otherAbi}`);
  });

  it.each([1, 127])('reports an unreadable APK archive separately from missing libraries (exit %s)', (status) => {
    const root = mkdtempSync(join(tmpdir(), 'boardsesh-apk-list-test-'));
    temporaryRoots.push(root);
    const filename = join(root, 'explicit.apk');
    writeFileSync(filename, 'unreadable archive or unavailable unzip');
    vi.mocked(runCapture).mockReturnValue({ status, stdout: '', stderr: 'archive listing failed' });
    expect(() => resolveAndroidApk({ appPath: filename })).toThrow('Cannot list APK archive');
    expect(() => resolveAndroidApk({ appPath: filename })).not.toThrow('no x86_64');
  });
});
