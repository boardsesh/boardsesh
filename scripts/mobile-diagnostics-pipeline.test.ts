import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { uploadNativeSymbols } from './lib/mobile-native-symbols';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseSentryElfDebugId,
  resolveNdkReadelf,
  parseElfDiagnostics,
  matchOwnedElf,
  assertPackagedOwnedLibraries,
  OWNED_ANDROID_LIBRARIES,
} from './mobile-upload-android-symbols';
import { assertMatchingMachOUuids, parseMachOUuids } from './mobile-upload-dsyms';
import { validateEmbeddedDebugId } from './mobile-upload-embedded-sourcemaps';
import { auditNativeDiagnosticEvent } from './mobile-diagnostics-audit';

describe('native symbol uploads', () => {
  const options = {
    executablePath: 'sentry-cli',
    directory: '/native',
    mobileDir: '/mobile',
    environment: process.env,
    expectedIds: ['app', 'extension', 'extension'],
  };

  it('accepts existing and newly processed symbols only after each ID matches', () => {
    const calls: string[][] = [];
    const summary = uploadNativeSymbols({
      ...options,
      spawnSentryCli: (_executable, args) => {
        calls.push(args);
        const outcome = args.includes('app')
          ? '> Uploaded 1 missing debug information file\nOK app (Boardsesh; arm64 debug companion)'
          : '> Nothing to upload, all files are on the server';
        return { status: 0, stdout: '> Found 1 debug information file\n' + outcome };
      },
    });
    expect(calls).toEqual(['app', 'extension'].map((id) => ['debug-files', 'upload', '--wait', '--id', id, '/native']));
    expect(summary).toEqual({ found: 2, uploaded: 1, debugCompanions: 1 });
  });

  it('refuses an empty inventory or a missing ID even with duplicate matches for another ID', () => {
    expect(() => uploadNativeSymbols({ ...options, expectedIds: [] })).toThrow('No owned debug IDs');
    expect(() =>
      uploadNativeSymbols({
        ...options,
        spawnSentryCli: (_executable, args) => ({
          status: 0,
          stdout: args.includes('app') ? '> Found 2 debug information files' : '> Found 0 debug information files',
        }),
      }),
    ).toThrow('no debug information files for extension');
  });

  it('fails if Sentry rejected a matching ELF file', () => {
    expect(() =>
      uploadNativeSymbols({
        ...options,
        expectedIds: ['elf'],
        spawnSentryCli: () => ({ status: 1, stdout: '> Found 1 debug information file' }),
      }),
    ).toThrow('exit code 1');
  });

  it.each([
    ['ios-testflight-rn', 'Upload iOS dSYMs to Sentry', 'scripts/mobile-upload-dsyms.ts'],
    ['android-apk-rn', 'Upload Android native symbols', 'scripts/mobile-upload-android-symbols.ts'],
  ])('uses trusted symbol tooling after packaging in %s', (name, upload, wrapper) => {
    const workflow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
    const restore = workflow.indexOf('- name: Restore trusted native symbol uploader');
    expect(restore).toBeGreaterThan(workflow.indexOf('- name: Validate and upload'));
    expect(restore).toBeLessThan(workflow.indexOf('- name: ' + upload));
    const step = workflow.slice(restore, workflow.indexOf('- name: ' + upload));
    expect(step).toContain('TRUSTED_WORKFLOW_SHA: ${{ github.workflow_sha }}');
    expect(step).toContain('scripts/lib/mobile-native-symbols.ts ' + wrapper);
    expect(step).toContain('git show "$TRUSTED_WORKFLOW_SHA:$tooling_path"');
    expect(step).not.toContain('SENTRY_AUTH_TOKEN');
  });
});

describe('native artifact gates', () => {
  it('uses the NDK readelf symlink by name and rejects a broken target', () => {
    const sdk = mkdtempSync(join(tmpdir(), 'android-symbols-'));
    try {
      const bin = join(sdk, 'ndk', '27.1.12297006', 'toolchains', 'llvm', 'prebuilt', 'linux-x86_64', 'bin');
      mkdirSync(bin, { recursive: true });
      const readelf = join(bin, 'llvm-readelf');
      symlinkSync('llvm-readobj', readelf);
      expect(() => resolveNdkReadelf(sdk)).toThrow('no llvm-readelf');
      writeFileSync(join(bin, 'llvm-readobj'), '');
      expect(resolveNdkReadelf(sdk)).toBe(readelf);
    } finally {
      rmSync(sdk, { recursive: true, force: true });
    }
  });

  it('requires usable Sentry DWARF for the packaged ELF code ID', () => {
    const checked = {
      type: 'elf',
      is_usable: true,
      features: 'debug, unwind',
      variants: [{ debug_id: 'test-id', code_id: 'abc123' }],
    };
    expect(parseSentryElfDebugId(JSON.stringify(checked), 'abc123')).toBe('test-id');
    expect(() => parseSentryElfDebugId(JSON.stringify({ ...checked, features: 'symtab, unwind' }), 'abc123')).toThrow(
      'usable DWARF',
    );
    expect(() => parseSentryElfDebugId(JSON.stringify(checked), 'different-build')).toThrow('usable DWARF');
  });
  it('requires every owned ELF in every ABI of each actual archive', () => {
    const entries = OWNED_ANDROID_LIBRARIES.map((name) => ({ name, abi: 'arm64-v8a' }));
    expect(() => assertPackagedOwnedLibraries('app-release.aab', entries)).not.toThrow();
    expect(() => assertPackagedOwnedLibraries('app-release.aab', entries.slice(1))).toThrow(
      'absent from app-release.aab',
    );
    expect(() =>
      assertPackagedOwnedLibraries('app-release.apk', [...entries, { name: 'libvendor.so', abi: 'x86_64' }]),
    ).toThrow('x86_64');
  });
  it('rejects a stripped symbol candidate or an architecture/build mismatch', () => {
    const packaged = { name: 'libboard_renderer_jni.so', abi: 'arm64-v8a', buildId: 'abc123' };
    const candidate = {
      path: '/symbols/libboard_renderer_jni.so',
      abi: 'arm64-v8a',
      buildId: 'abc123',
      hasDwarf: true,
    };
    expect(matchOwnedElf(packaged, [candidate])).toBe(candidate.path);
    for (const changed of [{ hasDwarf: false }, { abi: 'x86_64' }, { buildId: 'deadbeef' }]) {
      expect(() => matchOwnedElf(packaged, [{ ...candidate, ...changed }])).toThrow('No matching DWARF');
    }
    expect(() => parseElfDiagnostics('.debug_info')).toThrow('build ID');
    expect(parseElfDiagnostics('Build ID: abC123\n .debug_info')).toEqual({ buildId: 'abc123', hasDwarf: true });
  });
  it('requires a matching UUID for every shipped Mach-O architecture', () => {
    const arm = parseMachOUuids('UUID: 11111111-1111-1111-1111-111111111111 (arm64) /app');
    const intel = parseMachOUuids('UUID: 11111111-1111-1111-1111-111111111111 (x86_64) /app');
    expect(() => assertMatchingMachOUuids(arm, arm)).not.toThrow();
    expect(() => assertMatchingMachOUuids(arm, intel)).toThrow('UUID/architecture');
    expect(() => assertMatchingMachOUuids([], arm)).toThrow();
  });
});
describe('native crash evidence audit', () => {
  const event = {
    exception: { values: [{ type: 'SIGABRT', mechanism: { type: 'TombstoneMerged' } }] },
    threads: {
      values: [
        {
          crashed: true,
          stacktrace: { frames: [{ function: 'boardsesh_test_abort', filename: 'renderer_jni.cpp', lineno: 42 }] },
        },
      ],
    },
    debug_meta: { images: [{ debug_id: 'owned-build-id' }] },
    contexts: { diagnostics: { launchId: 'test-launch' } },
    tags: { source: 'sentry-test', test_run_id: 'test-run', ota_update_id: 'running-update', ota_is_embedded: 'false' },
    attachments: [{ name: 'tombstone.txt', size: 1024 }],
  };
  it('accepts owned source evidence and rejects system-only aborts', () => {
    expect(
      auditNativeDiagnosticEvent(event, 'android', true, {
        testRunId: 'test-run',
        launchId: 'test-launch',
        updateId: 'running-update',
        embedded: false,
      }),
    ).toEqual([]);
    expect(
      auditNativeDiagnosticEvent({ event, attachments: event.attachments }, 'android', true, {
        testRunId: 'wrong-run',
        updateId: 'new-next-launch-update',
        embedded: true,
      }),
    ).toHaveLength(3);
    expect(
      auditNativeDiagnosticEvent(
        {
          ...event,
          threads: { values: [{ crashed: true, stacktrace: { frames: [] } }] },
          exception: {
            values: [
              {
                type: 'SIGABRT',
                stacktrace: { frames: [{ function: 'boardsesh_abort', filename: 'renderer_jni.cpp', lineno: 42 }] },
              },
            ],
          },
        },
        'android',
      ),
    ).toContain('No owned frame symbolicated to a source line.');
    expect(auditNativeDiagnosticEvent({ ...event, threads: { values: [] } }, 'android', true)).toContain(
      'No identified crashing thread.',
    );
    expect(auditNativeDiagnosticEvent({ ...event, debug_meta: {} }, 'ios')).toContain('No native debug image IDs.');
    expect(auditNativeDiagnosticEvent({ ...event, attachments: [] }, 'android', true)).toContain(
      'Android event has no nonempty raw tombstone attachment metadata.',
    );
  });
});

describe('packaged source map gate', () => {
  const debugId = '11111111-1111-1111-1111-111111111111';
  it('requires the declared map ID in the actual packaged bytes', () => {
    expect(validateEmbeddedDebugId(Buffer.from(`Hermes ${debugId}`), { debug_id: debugId })).toBe(debugId);
    expect(() => validateEmbeddedDebugId(Buffer.from('stale bundle'), { debug_id: debugId })).toThrow(
      'matching Debug ID',
    );
    expect(() => validateEmbeddedDebugId(Buffer.from(debugId), {})).toThrow('matching Debug ID');
  });
});

describe('native publication ordering', () => {
  it('gates store publication on actual archive bundles and native inventory', async () => {
    const { readFileSync } = await import('node:fs');
    const android = readFileSync(new URL('../.github/workflows/android-apk-rn.yml', import.meta.url), 'utf8');
    const ios = readFileSync(new URL('../.github/workflows/ios-testflight-rn.yml', import.meta.url), 'utf8');
    expect(android.indexOf('- name: Validate and upload AAB embedded source maps')).toBeLessThan(
      android.indexOf('id: play_upload'),
    );
    expect(android.indexOf('- name: Upload Android native symbols')).toBeLessThan(android.indexOf('id: play_upload'));
    expect(android).toContain('unzip -p "$aab_path" base/assets/index.android.bundle');
    expect(android).toContain('cmp "$bundle_path" "$packaged_bundle"');
    expect(ios.indexOf('- name: Validate and upload embedded iOS source maps')).toBeLessThan(
      ios.indexOf('id: testflight_upload'),
    );
    expect(ios).toContain('COMPOSE_SOURCEMAP_PATH:');
    expect(ios).toContain('SENTRY_DISABLE_AUTO_UPLOAD=true');
  });
});
