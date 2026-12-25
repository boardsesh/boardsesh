/// <reference types="node" />

import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_ID,
  BASELINE_IDS,
  COMMIT,
  EXPORT_ASSET_HASH,
  requestUrl,
  RUNTIME,
  stageFixture,
} from './__tests__/helpers/ota-archive-fixtures';
import { expectationFromReceipt } from './lib/ota-boot-check';
import { runReleaseBundle } from './mobile-release-ota-bundle';
import {
  validateSourceMapOutput,
  verifySourceMapReceipt,
  type UploadSourceMapsOptions,
} from './mobile-upload-sourcemaps';

const DEBUG_ID = '12345678-1234-4abc-9def-1234567890ab';
const MANIFEST = 'https://updates.boardsesh.com/manifest';
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('base64url');

function fixture(platform: 'ios' | 'android' = 'ios') {
  const { root } = stageFixture();
  const output = join(root, 'outputs');
  const bundleDir = join(root, 'candidate');
  const archive = join(bundleDir, 'export');
  const relativeBundle = `_expo/static/js/${platform}/main.hbc`;
  const bytes = Buffer.from(`Hermes ${platform} ${DEBUG_ID}`);
  const config = {
    runtimeVersion: { policy: 'fingerprint' },
    updates: {
      url: MANIFEST,
      requestHeaders: { 'expo-app-id': APP_ID, 'expo-channel-name': 'production', 'xprem-branch': '' },
    },
  };
  const env: NodeJS.ProcessEnv = {
    RELEASE_DIR: root,
    BUNDLE_DIR: bundleDir,
    PLATFORM: platform,
    SOURCE_SHA: COMMIT,
    RUNTIME_VERSION: RUNTIME,
    EXPO_UPDATES_URL: MANIFEST,
    GOOGLE_MAPS_API_KEY: 'android-config',
    GITHUB_OUTPUT: output,
    GITHUB_ACTIONS: 'true',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
  };
  const outputs = () =>
    Object.fromEntries(
      readFileSync(output, 'utf8')
        .trim()
        .split('\n')
        .map((line) => line.split('=')),
    );
  const run = vi.fn((command: string, args: string[], cwd: string, childEnv: NodeJS.ProcessEnv) => {
    expect(childEnv.GITHUB_OUTPUT).toBeUndefined();
    if (command === 'git') {
      expect(cwd).toBe(root);
      return args[0] === 'rev-parse' ? COMMIT : '';
    }
    expect(cwd).toBe(join(root, 'packages/mobile'));
    expect(command).toBe('vp');
    expect(childEnv.GOOGLE_MAPS_API_KEY).toBe(platform === 'ios' ? undefined : 'android-config');
    if (args[1] === 'expo-updates') {
      return JSON.stringify({ runtimeVersion: RUNTIME, fingerprintSources: [{}] });
    }
    if (args[2] === 'config') {
      return JSON.stringify(config);
    }
    expect(args).toEqual([
      'exec',
      'expo',
      'export',
      '--platform',
      platform,
      '--output-dir',
      archive,
      '--dump-sourcemap',
    ]);
    cpSync(join(root, platform), archive, { recursive: true, filter: (path) => !path.endsWith('expoConfig.json') });
    writeFileSync(join(archive, relativeBundle), bytes);
    writeFileSync(join(archive, relativeBundle + '.map'), JSON.stringify({ debugId: DEBUG_ID }));
    return '';
  });
  const prepare = async () => {
    await runReleaseBundle('export', env, { run });
    env.RECEIPT_SHA256 = outputs().receipt_sha256;
    env.MERGE_SHA = COMMIT;
    env.EOO_TOKEN = 'publish-token';
    delete env.RELEASE_DIR;
    run.mockReset().mockImplementation(() => {
      throw new Error('A publisher must not invoke Expo or the release checkout.');
    });
  };
  return { platform, archive, bundleDir, bytes, config, env, outputs, run, prepare };
}

async function prepared(platform: 'ios' | 'android' = 'ios', branch = 'production') {
  const candidate = fixture(platform);
  await candidate.prepare();
  const { env, run, config, bytes } = candidate;
  const events: string[] = [];
  const manifest = {
    id: BASELINE_IDS[platform],
    runtimeVersion: RUNTIME,
    launchAsset: { hash: hash(bytes) },
    assets: [{ hash: hash(Buffer.from([1, 2, 3])) }],
    extra: { branch, expoClient: config },
  };
  const fetchImpl = vi.fn(async (request: RequestInfo | URL, init: RequestInit = {}) => {
    const url = requestUrl(request);
    const headers = new Headers(init.headers);
    if (url.pathname === '/manifest') {
      events.push('probe');
      expect(headers.get('expo-platform')).toBe(platform);
      expect(headers.get('xprem-branch')).toBe(branch === 'production' ? '' : branch);
      return Response.json(manifest);
    }
    expect(url.pathname).toBe(`/${APP_ID}/requestUploadUrl/${branch}`);
    expect(url.searchParams.get('runtimeVersion')).toBe(RUNTIME);
    expect(url.searchParams.get('commitHash')).toBe(COMMIT);
    expect(headers.get('Authorization')).toBe('Bearer publish-token');
    events.push('publish');
    // Even if xprem deduplicated an existing export, prove its delivered bytes.
    return new Response('', { status: 406 });
  });
  const uploadMaps = vi.fn((options: UploadSourceMapsOptions) => {
    events.push('maps');
    expect(options.environment?.EOO_TOKEN).toBeUndefined();
    expect(options.environment?.SENTRY_AUTH_TOKEN).toBe('sentry-token');
    expect(options.mobileDir).toContain('packages/mobile');
    return validateSourceMapOutput(options.mobileDir!, options.outputDir!, platform);
  });
  if (branch === 'production') {
    env.SENTRY_AUTH_TOKEN = 'sentry-token';
    env.CANDIDATE_HASH = hash(bytes);
  }
  const execute = (command: string) =>
    runReleaseBundle(command, env, { run, fetchImpl, uploadMaps, verificationDelaysMs: [] });
  return { ...candidate, manifest, execute, uploadMaps, events };
}

describe('release candidate export', () => {
  it.each(['ios', 'android'] as const)('pins the exact %s source, runtime, bundle and archive', async (platform) => {
    const { env, run, outputs, bundleDir, bytes } = fixture(platform);
    await runReleaseBundle('export', env, { run });
    expect(run.mock.calls.filter(([, args]) => args[1] === 'expo-updates')).toHaveLength(2);
    const receipt = readFileSync(join(bundleDir, 'receipt.json'));
    expect(outputs()).toEqual({
      receipt_sha256: createHash('sha256').update(receipt).digest('hex'),
      bundle_hash: hash(bytes),
      bundle_sha256: createHash('sha256').update(bytes).digest('hex'),
    });
    expect(expectationFromReceipt(JSON.parse(receipt.toString()), platform, COMMIT)).toMatchObject({
      runtimeVersion: RUNTIME,
      bundleSha256: outputs().bundle_sha256,
    });
  });

  it.each([
    { SOURCE_SHA: 'f'.repeat(40) },
    { RUNTIME_VERSION: 'f'.repeat(40) },
    { EXPO_UPDATES_FINGERPRINT_OVERRIDE: RUNTIME },
    { EOO_TOKEN: 'token' },
    { SENTRY_AUTH_TOKEN: 'token' },
    { GOOGLE_MAPS_API_KEY: '' },
    { PLATFORM: 'all' },
  ])('rejects unsafe export inputs %j', async (overrides) => {
    const { env, run, bundleDir } = fixture('android');
    await expect(runReleaseBundle('export', { ...env, ...overrides }, { run })).rejects.toThrow();
    expect(existsSync(join(bundleDir, 'receipt.json'))).toBe(false);
  });

  it('rejects an archived runtime that disagrees with the resolver', async () => {
    const { config, env, run } = fixture();
    config.runtimeVersion.policy = 'appVersion';
    await expect(runReleaseBundle('export', env, { run })).rejects.toThrow('config runtime');
  });

  it('rejects a different OTA app even if the native hash appears to match', async () => {
    const { config, env, run } = fixture();
    config.updates.requestHeaders['expo-app-id'] = '12345678-1234-4abc-9def-1234567890ab';
    await expect(runReleaseBundle('export', env, { run })).rejects.toThrow('production app');
  });

  it('rejects mismatched archives and modifications to non-bundle files before publication', async () => {
    const { archive, env, execute, events } = await prepared();
    await execute('verify');
    const digest = env.RECEIPT_SHA256;
    env.RECEIPT_SHA256 = '0'.repeat(64);
    await expect(execute('publish')).rejects.toThrow('digest');
    env.RECEIPT_SHA256 = digest;
    writeFileSync(join(archive, 'assets', EXPORT_ASSET_HASH), 'modified');
    await expect(execute('publish')).rejects.toThrow('files differ');
    expect(events).toEqual([]);
  });

  it('checks the gate hash against the receipt before unlock and publication', async () => {
    const { env, execute, events } = await prepared();
    env.CANDIDATE_HASH = hash(Buffer.from('stale candidate'));
    await expect(execute('verify')).rejects.toThrow('gate hash');
    await expect(execute('publish')).rejects.toThrow('gate hash');
    expect(events).toEqual([]);
  });
});

describe('frozen release publication', () => {
  it('uploads maps from main before promotion, verifies live bytes and records acceptance', async () => {
    const { execute, events, bundleDir, archive, outputs } = await prepared('android');
    await execute('publish');
    expect(events).toEqual(['maps', 'publish', 'probe']);
    expect(outputs().update_id).toBe(BASELINE_IDS.android);
    expect(JSON.parse(readFileSync(join(bundleDir, 'publication.json'), 'utf8'))).toMatchObject({
      mapsAccepted: true,
      debugIds: [DEBUG_ID],
      updateId: BASELINE_IDS.android,
      branch: 'production',
      commitHash: COMMIT,
      receiptSha256: outputs().receipt_sha256,
    });
    // Confirm the release receipt also passes the regular OTA verifier with
    // the same export bytes staged under its expected directory layout.
    const retained = join(bundleDir, 'diagnostic-artifacts', 'android');
    cpSync(archive, join(retained, 'export'), { recursive: true });
    cpSync(archive, join(bundleDir, 'dist'), { recursive: true });
    cpSync(join(bundleDir, 'publication.json'), join(retained, 'receipt.json'));
    verifySourceMapReceipt(bundleDir, 'android', 'production', COMMIT);
  });

  it('blocks publication when Sentry fails', async () => {
    const { execute, uploadMaps, events } = await prepared();
    uploadMaps.mockImplementation(() => {
      throw new Error('map upload failed');
    });
    await expect(execute('publish')).rejects.toThrow('map upload failed');
    expect(events).toEqual([]);
  });

  it('blocks an incomplete Sentry receipt before sending the OTA', async () => {
    const { execute, uploadMaps, events } = await prepared();
    uploadMaps.mockReturnValue([]);
    await expect(execute('publish')).rejects.toThrow('Sentry accepted different Debug IDs');
    expect(events).toEqual([]);
  });

  it('boots a single platform on its staging branch without Sentry credentials', async () => {
    const { execute, events, outputs } = await prepared('ios', 'pr-release-ios');
    await execute('preview');
    expect(events).toEqual(['publish', 'probe']);
    const boot = JSON.parse(outputs().boot_receipt);
    expect(expectationFromReceipt(boot, 'ios', COMMIT).updateId).toBe(BASELINE_IDS.ios);
    expect(Object.keys(boot.platforms)).toEqual(['ios']);
  });

  it('restricts a PR workflow to its own numbered preview', async () => {
    const { env, execute, events } = await prepared('android', 'pr-54');
    env.GITHUB_REF = 'refs/pull/54/merge';
    env.GITHUB_EVENT_NAME = 'pull_request';
    for (const number of ['53', '0', '54/../production', '054']) {
      env.PREVIEW_PR_NUMBER = number;
      await expect(execute('preview')).rejects.toThrow('matching pull request');
    }
    env.PREVIEW_PR_NUMBER = '54';
    await expect(execute('publish')).rejects.toThrow('matching pull request');
    await execute('preview');
    expect(events).toEqual(['publish', 'probe']);
  });

  it('reconciles a lost publication record without requesting another OTA upload', async () => {
    const { env, events, execute, outputs } = await prepared();
    delete env.EOO_TOKEN;
    await execute('reconcile');
    expect(events).toEqual(['probe', 'maps', 'probe']);
    expect(outputs().update_id).toBe(BASELINE_IDS.ios);
  });

  it('refuses a moved head before claiming a successful recovery', async () => {
    const { execute, manifest, events, bundleDir } = await prepared();
    manifest.assets = [];
    await expect(execute('reconcile')).rejects.toThrow('asset hashes');
    expect(events).toEqual(['probe']);
    expect(existsSync(join(bundleDir, 'publication.json'))).toBe(false);
  });

  it('checks the reviewed SHA and trusted main ref before granting production access', async () => {
    const { execute, env, events } = await prepared();
    env.MERGE_SHA = 'd'.repeat(40);
    await expect(execute('publish')).rejects.toThrow('merge SHA');
    env.GITHUB_REF = 'refs/heads/release/ios/2.9.0';
    await expect(execute('publish')).rejects.toThrow('trusted main');
    env.GITHUB_REF = 'refs/heads/main';
    env.GITHUB_EVENT_NAME = 'pull_request_target';
    await expect(execute('preview')).rejects.toThrow('trusted main');
    await expect(execute('publish')).rejects.toThrow('trusted main');
    expect(events).toEqual([]);
  });
});
