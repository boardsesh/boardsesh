import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureProductionBaseline,
  connectEmptyBranchReader,
  parseCaptureArgs,
  parseStageReceipt,
  promoteArchivedOta,
  validateExport,
} from './mobile-ota-promote';
import { parsePromoteArgs } from './mobile-ota-promote';
import type { EmptyBranchReader, RolloutReader } from './mobile-ota-promote';
import type { XpremBranch, XpremChannel } from './lib/xprem-admin.mts';
import { restoredIds, unlockProof, unlockReceipt } from './__tests__/helpers/ota-unlock-fixtures';

const APP_ID = '007e6fd7-f200-448c-9449-8d48ba5d51fc';
const COMMIT = 'a'.repeat(40);
const EXPORT_ASSET_HASH = '0a328cd9c1afd0afe8e3b1ec5165b1b4';
const RUNTIME = 'b'.repeat(40);
// Real xprem IDs are content hashes in UUID shape, not RFC 4122 UUIDs: no
// version or variant digits. The iOS one was served by production on 2026-09-26.
const BASELINE_IDS = {
  ios: 'a96bbffc-e084-91c9-61ee-0107f5b6857b',
  android: '22222222-2222-9222-6222-222222222222',
};

const requestUrl = (input: RequestInfo | URL): URL => {
  const resolveRequestUrl = () => {
    if (input instanceof URL) {
      return input.href;
    }
    if (typeof input === 'string') {
      return input;
    }
    return input.url;
  };
  return new URL(resolveRequestUrl());
};

const temporaryDirectories: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function emptyTargetReader(branch = 'pr-beta') {
  const target: XpremBranch = { branchId: 2, branchName: branch, protected: true };
  const channel: XpremChannel = {
    releaseChannelId: 1,
    releaseChannelName: 'production',
    branchId: 1,
    branchName: 'production',
    branchSurfing: { enabled: true, pattern: 'pr-*' },
    rollout: null,
  };
  const reader: EmptyBranchReader = {
    getBranches: vi.fn(async () => [target]),
    getChannels: vi.fn(async () => [channel]),
    getRuntimeVersions: vi.fn(async (): Promise<string[]> => []),
  };
  return { reader, target, channel };
}

function stageFixture() {
  const root = mkdtempSync(join(tmpdir(), 'boardsesh-ota-promote-'));
  temporaryDirectories.push(root);
  const hashes: Record<'ios' | 'android', string> = { ios: '', android: '' };
  for (const platform of ['ios', 'android'] as const) {
    const directory = join(root, platform);
    mkdirSync(join(directory, '_expo', 'static', 'js', platform), { recursive: true });
    mkdirSync(join(directory, 'assets'), { recursive: true });
    const bundle = `_expo/static/js/${platform}/main.hbc`;
    const bytes = Buffer.from(`${platform}: original staged bundle`);
    writeFileSync(join(directory, bundle), bytes);
    // Real `expo export` shape: content-hash file name, type only in `ext`.
    writeFileSync(join(directory, 'assets', EXPORT_ASSET_HASH), Buffer.from([1, 2, 3]));
    writeFileSync(
      join(directory, 'metadata.json'),
      JSON.stringify({
        version: 0,
        bundler: 'metro',
        fileMetadata: { [platform]: { bundle, assets: [{ path: `assets/${EXPORT_ASSET_HASH}`, ext: 'png' }] } },
      }),
    );
    writeFileSync(
      join(directory, 'expoConfig.json'),
      JSON.stringify({
        updates: { requestHeaders: { 'expo-app-id': APP_ID, 'expo-channel-name': 'production' } },
      }),
    );
    hashes[platform] = createHash('sha256').update(bytes).digest('hex');
  }
  const receiptPath = join(root, 'receipt.json');
  writeFileSync(
    receiptPath,
    JSON.stringify({
      commitHash: COMMIT,
      message: 'Test staged release',
      platforms: {
        ios: { runtimeVersion: RUNTIME, bundleSha256: hashes.ios },
        android: { runtimeVersion: RUNTIME, bundleSha256: hashes.android },
      },
      baselineProductionUpdateIds: BASELINE_IDS,
    }),
  );
  return { root, receiptPath, hashes, iosExport: join(root, 'ios'), androidExport: join(root, 'android') };
}

/** Put a Hermes map next to each staged bundle, where `expo export --dump-sourcemap` leaves it. */
function writeSourcemaps(fixture: ReturnType<typeof stageFixture>) {
  const write = (platform: 'ios' | 'android') => {
    const path = `_expo/static/js/${platform}/main.hbc.map`;
    const bytes = Buffer.from(JSON.stringify({ version: 3, sources: [`${platform}.tsx`], mappings: 'AAAA' }));
    writeFileSync(join(fixture.root, platform, path), bytes);
    return { path, bytes };
  };
  return { ios: write('ios'), android: write('android') };
}

function fetchServer(
  fixture: ReturnType<typeof stageFixture>,
  statusByPlatform: Partial<Record<'ios' | 'android', number>> = {},
  uploadRequestStatusByPlatform: Partial<Record<'ios' | 'android', number>> = {},
) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = requestUrl(input);
    calls.push({ url, init });
    if (url.pathname.includes('/requestUploadUrl/production')) {
      const platform = url.searchParams.get('platform') as 'ios' | 'android';
      const uploadRequestStatus = uploadRequestStatusByPlatform[platform];
      if (uploadRequestStatus !== undefined) {
        return new Response('', { status: uploadRequestStatus });
      }
      const filePath = `_expo/static/js/${platform}/main.hbc`;
      return Response.json({
        updateId: platform === 'ios' ? 101 : 102,
        // Only one file needs a PUT: xprem already holds the rest by content hash.
        uploadRequests: [
          {
            requestUploadUrl: `https://bucket.example/${platform}/bundle`,
            fileName: 'main.hbc',
            filePath,
            headers: { 'x-amz-meta-source': 'staged' },
          },
        ],
      });
    }
    if (url.pathname.includes('/markUpdateAsUploaded/production')) {
      const platform = url.searchParams.get('platform') as 'ios' | 'android';
      return new Response('', { status: statusByPlatform[platform] ?? 200 });
    }
    if (url.pathname === '/manifest') {
      const headers = new Headers(init.headers);
      const platform = headers.get('expo-platform') as 'ios' | 'android';
      const bundleHash = Buffer.from(fixture.hashes[platform], 'hex').toString('base64url');
      const assetHash = createHash('sha256')
        .update(Buffer.from([1, 2, 3]))
        .digest('base64url');
      const expoClient = JSON.parse(readFileSync(join(fixture.root, platform, 'expoConfig.json'), 'utf8')) as unknown;
      return Response.json({
        id: BASELINE_IDS[platform],
        runtimeVersion: RUNTIME,
        launchAsset: { hash: bundleHash },
        assets: [{ hash: assetHash }],
        extra: { branch: 'production', expoClient },
      });
    }
    return new Response('', { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function restoredControlServer(fixture: ReturnType<typeof stageFixture>, unchangedIos = false) {
  const server = fetchServer(fixture, {}, unchangedIos ? { ios: 406 } : {});
  const manifestReads = { ios: 0, android: 0 };
  const currentIds = { ...restoredIds };
  const fetchImpl = vi.fn<typeof fetch>(async (input, init = {}) => {
    const response = await server.fetchImpl(input, init);
    if (requestUrl(input).pathname !== '/manifest') {
      return response;
    }
    const platform = new Headers(init.headers).get('expo-platform') as 'ios' | 'android';
    manifestReads[platform] += 1;
    return Response.json({ ...((await response.json()) as object), id: currentIds[platform] });
  });
  const authorization = {
    proof: unlockProof,
    receipt: unlockReceipt({
      appId: APP_ID,
      runtimes: { ios: RUNTIME, android: RUNTIME },
      baselines: BASELINE_IDS,
    }),
  };
  return { ...server, fetchImpl, manifestReads, currentIds, authorization };
}

describe('attested control replacements for immediate production', () => {
  it.each([
    ['GITHUB_REPOSITORY', 'Invalid unlock repository'],
    ['OTA_UNLOCK_REQUEST_ID', 'Invalid unlock receipt request id'],
    ['OTA_UNLOCK_RUN_ID', 'Unlock run ID'],
    ['OTA_UNLOCK_HEAD_SHA', 'Invalid unlock head SHA'],
  ])('rejects a receipt when proof environment %s is missing or empty', (variable, expectedError) => {
    const fixture = stageFixture();
    const unlockPath = join(fixture.root, 'unlock.json');
    writeFileSync(
      unlockPath,
      JSON.stringify(
        unlockReceipt({ appId: APP_ID, runtimes: { ios: RUNTIME, android: RUNTIME }, baselines: BASELINE_IDS }),
      ),
    );
    for (const missing of [undefined, '']) {
      const environment: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_REPOSITORY: unlockProof.repository,
        OTA_UNLOCK_RECEIPT: unlockPath,
        OTA_UNLOCK_REQUEST_ID: unlockProof.requestId,
        OTA_UNLOCK_RUN_ID: String(unlockProof.runId),
        OTA_UNLOCK_HEAD_SHA: unlockProof.headSha,
        EXPO_UPDATES_URL: 'http://127.0.0.1:1/manifest',
        EOO_TOKEN: 'test-token',
      };
      if (missing === undefined) {
        delete environment[variable];
      } else {
        environment[variable] = missing;
      }
      const result = spawnSync(
        process.execPath,
        [
          '--experimental-strip-types',
          fileURLToPath(new URL('./mobile-ota-promote.ts', import.meta.url)),
          '--receipt',
          fixture.receiptPath,
          '--ios-export',
          fixture.iosExport,
          '--android-export',
          fixture.androidExport,
        ],
        { env: environment, encoding: 'utf8', timeout: 10_000 },
      );
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(expectedError);
    }
  });
  it.each([false, true])(
    'accepts only attested heads, including unchanged iOS=%s, without modifying the stage',
    async (unchangedIos) => {
      const fixture = stageFixture();
      const original = readFileSync(fixture.receiptPath, 'utf8');
      const server = restoredControlServer(fixture, unchangedIos);
      await promoteArchivedOta({
        ...fixture,
        manifestUrl: 'https://updates.test/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
        unlockAuthorization: server.authorization,
        verificationDelaysMs: [],
      });
      expect(server.calls.filter((call) => call.init.method === 'PUT')).toHaveLength(unchangedIos ? 1 : 2);
      expect(readFileSync(fixture.receiptPath, 'utf8')).toBe(original);
    },
  );
  it('keeps refusing restored UUIDs without a trusted receipt', async () => {
    const fixture = stageFixture();
    const server = restoredControlServer(fixture);
    await expect(
      promoteArchivedOta({
        ...fixture,
        manifestUrl: 'https://updates.test/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      }),
    ).rejects.toThrow('refusing stale OTA promotion');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });
  it('refuses an unrelated replacement before upload even if its content matches', async () => {
    const fixture = stageFixture();
    const server = restoredControlServer(fixture);
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      if (server.manifestReads.ios >= 1) {
        server.currentIds.ios = '99999999-9999-9999-6999-999999999999';
      }
      return server.fetchImpl(input, init);
    });
    await expect(
      promoteArchivedOta({
        ...fixture,
        manifestUrl: 'https://updates.test/manifest',
        token: 'test-token',
        fetchImpl,
        unlockAuthorization: server.authorization,
      }),
    ).rejects.toThrow('refusing stale OTA promotion');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });
  it('rechecks an attested 406 side before uploading the other platform', async () => {
    const fixture = stageFixture();
    const server = restoredControlServer(fixture, true);
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      if (server.manifestReads.ios >= 2) {
        server.currentIds.ios = '99999999-9999-9999-6999-999999999999';
      }
      return server.fetchImpl(input, init);
    });
    await expect(
      promoteArchivedOta({
        ...fixture,
        manifestUrl: 'https://updates.test/manifest',
        token: 'test-token',
        fetchImpl,
        unlockAuthorization: server.authorization,
      }),
    ).rejects.toThrow('unchanged baseline UUID differs');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });
  it('rejects a foreign branch, rollout mode or forged no-op before any publication request', async () => {
    const fixture = stageFixture();
    const server = restoredControlServer(fixture);
    const options = {
      ...fixture,
      manifestUrl: 'https://updates.test/manifest',
      token: 'test-token',
      fetchImpl: server.fetchImpl,
      unlockAuthorization: server.authorization,
    };
    await expect(promoteArchivedOta({ ...options, branch: 'pr-staging' })).rejects.toThrow('immediate production');
    await expect(
      promoteArchivedOta({
        ...options,
        rollout: {
          percentage: 10,
          receiptPath: 'unused',
          connect: async () => {
            throw new Error('must not connect');
          },
        },
      }),
    ).rejects.toThrow('immediate production');
    server.authorization.receipt.platforms.ios.mode = 'unchanged';
    await expect(promoteArchivedOta(options)).rejects.toThrow('no-op');
    expect(server.fetchImpl).not.toHaveBeenCalled();
  });
});

describe('stage receipt and export validation', () => {
  it('requires both platforms and valid fingerprints', () => {
    expect(() => parseStageReceipt({ commitHash: COMMIT, message: '', platforms: {} })).toThrow('Stage ios');
  });

  it('requires explicit baseline IDs and validates capture arguments', () => {
    const fixture = stageFixture();
    const raw = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as Record<string, unknown>;
    delete raw.baselineProductionUpdateIds;
    expect(() => parseStageReceipt(raw)).toThrow('baselineProductionUpdateIds');
    expect(
      parseCaptureArgs([
        '--capture-baseline',
        '--app-id',
        APP_ID,
        '--ios-runtime',
        RUNTIME,
        '--android-runtime',
        RUNTIME,
        '--out',
        'ota-stage/baseline.json',
      ]),
    ).toMatchObject({ appId: APP_ID, out: 'ota-stage/baseline.json' });
  });

  it('rejects a bundle whose bytes differ from the receipt', () => {
    const fixture = stageFixture();
    writeFileSync(join(fixture.iosExport, '_expo/static/js/ios/main.hbc'), 'modified after staging');
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('differs from stage receipt');
  });

  it('accepts extensionless hashed assets and rejects a mismatched extension', () => {
    const fixture = stageFixture();
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).not.toThrow();
    for (const asset of [
      { path: 'assets/icon.jpg', ext: 'png' },
      { path: 'assets/not-a-hash', ext: 'png' },
      { path: `assets/${EXPORT_ASSET_HASH}`, ext: '../png' },
    ]) {
      writeFileSync(join(fixture.iosExport, asset.path), Buffer.from([1]));
      writeFileSync(
        join(fixture.iosExport, 'metadata.json'),
        JSON.stringify({
          version: 0,
          bundler: 'metro',
          fileMetadata: { ios: { bundle: '_expo/static/js/ios/main.hbc', assets: [asset] } },
        }),
      );
      expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('asset extension mismatch');
    }
  });

  it('rejects a symbolic link inside the export', () => {
    const fixture = stageFixture();
    const original = join(fixture.iosExport, '_expo/static/js/ios/main.hbc');
    const moved = join(fixture.iosExport, '_expo/static/js/ios/actual.hbc');
    writeFileSync(moved, readFileSync(original));
    rmSync(original);
    symlinkSync(moved, original);
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('symbolic link');
  });

  it('finds the source map next to the bundle, and reports none when it is absent', () => {
    const fixture = stageFixture();
    const withoutMap = validateExport(fixture.iosExport, 'ios', fixture.hashes.ios);
    expect(withoutMap.sourcemapPath).toBeNull();
    const maps = writeSourcemaps(fixture);
    const withMap = validateExport(fixture.iosExport, 'ios', fixture.hashes.ios);
    expect(withMap.sourcemapPath).toBe(maps.ios.path);
    // Uploadable, but never part of the manifest's asset list.
    expect(withMap.files.has(maps.ios.path)).toBe(true);
    expect(withMap.assetPaths).not.toContain(maps.ios.path);
  });

  it('rejects a source map that is a symbolic link', () => {
    const fixture = stageFixture();
    const outside = join(fixture.root, 'outside.map');
    writeFileSync(outside, '{}');
    symlinkSync(outside, join(fixture.iosExport, '_expo/static/js/ios/main.hbc.map'));
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('symbolic link');
  });

  it('rejects a source map link that points nowhere, and does not read it as no map', () => {
    const fixture = stageFixture();
    symlinkSync(join(fixture.root, 'gone.map'), join(fixture.iosExport, '_expo/static/js/ios/main.hbc.map'));
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('Expo export file is missing');
  });

  it('rejects metadata paths that escape the export', () => {
    const fixture = stageFixture();
    writeFileSync(
      join(fixture.iosExport, 'metadata.json'),
      JSON.stringify({
        version: 0,
        bundler: 'metro',
        fileMetadata: { ios: { bundle: '../outside.hbc', assets: [] } },
      }),
    );
    expect(() => validateExport(fixture.iosExport, 'ios', fixture.hashes.ios)).toThrow('not normalized');
  });
});

describe('exact-byte production promotion', () => {
  it('captures an explicit null only for a no-update directive', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const noUpdateFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (requestUrl(input).pathname === '/manifest' && new Headers(init.headers).get('expo-platform') === 'ios') {
        return new Response(
          '--boundary\r\nexpo-part-type: directive\r\ncontent-type: application/json\r\n\r\n' +
            '{"type":"noUpdateAvailable"}\r\n--boundary--\r\n',
          { headers: { 'Content-Type': 'multipart/mixed; boundary=boundary' } },
        );
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      captureProductionBaseline({
        manifestUrl: 'https://updates.example/manifest',
        appId: APP_ID,
        runtimeVersions: { ios: RUNTIME, android: RUNTIME },
        fetchImpl: noUpdateFetch,
      }),
    ).resolves.toEqual({ ios: null, android: BASELINE_IDS.android });
  });

  it('fails closed on rollback or malformed baseline responses', async () => {
    const fixture = stageFixture();
    for (const body of ['{"type":"rollBackToEmbedded"}', '{"unknown":true}']) {
      const server = fetchServer(fixture);
      const badFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if (requestUrl(input).pathname === '/manifest' && new Headers(init.headers).get('expo-platform') === 'ios') {
          return new Response(body, { headers: { 'Content-Type': 'application/json' } });
        }
        return server.fetchImpl(input, init);
      }) as unknown as typeof fetch;
      await expect(
        captureProductionBaseline({
          manifestUrl: 'https://updates.example/manifest',
          appId: APP_ID,
          runtimeVersions: { ios: RUNTIME, android: RUNTIME },
          fetchImpl: badFetch,
        }),
      ).rejects.toThrow();
    }
  });

  it('rejects a newer production update before requesting upload leases', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const changedFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (requestUrl(input).pathname === '/manifest' && new Headers(init.headers).get('expo-platform') === 'ios') {
        const response = await server.fetchImpl(input, init);
        const body = JSON.parse(await response.text()) as Record<string, unknown>;
        body.id = '33333333-3333-4333-8333-333333333333';
        return Response.json(body);
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: changedFetch,
      }),
    ).rejects.toThrow('changed since staging began');
    expect(server.calls.some((call) => call.url.pathname.includes('/requestUploadUrl/production'))).toBe(false);
  });

  it('allows a new runtime with no production update until this promotion finalizes', async () => {
    const fixture = stageFixture();
    const receipt = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as {
      baselineProductionUpdateIds: { ios: string | null; android: string | null };
    };
    receipt.baselineProductionUpdateIds.ios = null;
    writeFileSync(fixture.receiptPath, JSON.stringify(receipt));
    const server = fetchServer(fixture);
    let iosFinalized = false;
    const noUpdateFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      const platform = new Headers(init.headers).get('expo-platform');
      if (url.pathname === '/manifest' && platform === 'ios' && !iosFinalized) {
        return Response.json({ type: 'noUpdateAvailable' });
      }
      const response = await server.fetchImpl(input, init);
      if (url.pathname.includes('/markUpdateAsUploaded/production') && url.searchParams.get('platform') === 'ios') {
        iosFinalized = true;
      }
      return response;
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: noUpdateFetch,
    });
  });

  it('blocks a new runtime when production gains an update after staging', async () => {
    const fixture = stageFixture();
    const receipt = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as {
      baselineProductionUpdateIds: { ios: string | null; android: string | null };
    };
    receipt.baselineProductionUpdateIds.ios = null;
    writeFileSync(fixture.receiptPath, JSON.stringify(receipt));
    const server = fetchServer(fixture);
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      }),
    ).rejects.toThrow('changed since staging began');
    expect(server.calls.some((call) => call.url.pathname.includes('/requestUploadUrl/production'))).toBe(false);
  });

  it('checks the baseline again immediately before each platform upload', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    let iosProbeCount = 0;
    const changedFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (requestUrl(input).pathname === '/manifest' && new Headers(init.headers).get('expo-platform') === 'ios') {
        iosProbeCount++;
        const response = await server.fetchImpl(input, init);
        if (iosProbeCount === 2) {
          const body = JSON.parse(await response.text()) as Record<string, unknown>;
          body.id = '33333333-3333-4333-8333-333333333333';
          return Response.json(body);
        }
        return response;
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: changedFetch,
      }),
    ).rejects.toThrow('changed since staging began');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });

  it('uploads archived bundle bytes to production without invoking an exporter', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: server.fetchImpl,
    });
    const requests = server.calls.filter((call) => call.url.pathname.includes('/requestUploadUrl/production'));
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      const platform = request.url.searchParams.get('platform') as 'ios' | 'android';
      const body = JSON.parse(request.init.body as string) as {
        files: unknown[];
        fileNames?: unknown;
        message: string;
      };
      // xprem 3.2.0+ reads only `files`; the pre-3.2 `fileNames` shape is rejected.
      expect(body.fileNames).toBeUndefined();
      const exportRoot = join(fixture.root, platform);
      const sha256 = (relativePath: string) =>
        createHash('sha256')
          .update(readFileSync(join(exportRoot, relativePath)))
          .digest('base64url');
      const md5 = (relativePath: string) =>
        createHash('md5')
          .update(readFileSync(join(exportRoot, relativePath)))
          .digest('hex');
      const bundlePath = `_expo/static/js/${platform}/main.hbc`;
      const assetPath = `assets/${EXPORT_ASSET_HASH}`;
      expect(body.files).toEqual([
        { path: 'metadata.json', hash: sha256('metadata.json'), role: 'config' },
        { path: 'expoConfig.json', hash: sha256('expoConfig.json'), role: 'config' },
        { path: bundlePath, hash: sha256(bundlePath), key: md5(bundlePath), ext: 'hbc', role: 'launch' },
        { path: assetPath, hash: sha256(assetPath), key: md5(assetPath), ext: 'png', role: 'asset' },
      ]);
      expect(body.message).toBe('Test staged release');
      expect(request.url.searchParams.get('commitHash')).toBe(COMMIT);
      expect(request.url.searchParams.get('runtimeVersion')).toBe(RUNTIME);
    }
    expect(requests[0].url.searchParams.get('publishGroup')).toBe(requests[1].url.searchParams.get('publishGroup'));
    const puts = server.calls.filter((call) => call.init.method === 'PUT');
    expect(puts).toHaveLength(2);
    for (const platform of ['ios', 'android'] as const) {
      const upload = puts.find((call) => call.url.pathname.includes(platform));
      expect(Buffer.from(upload?.init.body as Buffer)).toEqual(
        readFileSync(join(fixture.root, platform, `_expo/static/js/${platform}/main.hbc`)),
      );
      expect(upload?.init.redirect).toBe('error');
      expect(upload?.init.headers).toMatchObject({ 'x-amz-meta-source': 'staged' });
    }
    expect(server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/production'))).toHaveLength(
      2,
    );
  });

  it('promotes an export without a source map, and says the errors stay unsymbolicated', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      });
      for (const platform of ['ios', 'android']) {
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`${platform}: staged export has no source map`));
      }
    } finally {
      warn.mockRestore();
    }
    const requests = server.calls.filter((call) => call.url.pathname.includes('/requestUploadUrl/production'));
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(JSON.parse(request.init.body as string)).not.toHaveProperty('sourcemap');
    }
    expect(server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/production'))).toHaveLength(
      2,
    );
  });

  it('names a source map only for the platform whose export has one', async () => {
    const fixture = stageFixture();
    const maps = writeSourcemaps(fixture);
    rmSync(join(fixture.root, 'android', maps.android.path));
    const server = fetchServer(fixture);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('android: staged export has no source map'));
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('ios: staged export has no source map'));
    } finally {
      warn.mockRestore();
    }
    const bodyFor = (platform: 'ios' | 'android') => {
      const request = server.calls.find(
        (call) =>
          call.url.pathname.includes('/requestUploadUrl/production') &&
          call.url.searchParams.get('platform') === platform,
      );
      return JSON.parse(request?.init.body as string) as { sourcemap?: { path: string } };
    };
    expect(bodyFor('ios').sourcemap?.path).toBe(maps.ios.path);
    expect(bodyFor('android')).not.toHaveProperty('sourcemap');
    expect(server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/production'))).toHaveLength(
      2,
    );
  });

  it('names the staged source map beside the files, and uploads nothing when the server already holds it', async () => {
    const fixture = stageFixture();
    const maps = writeSourcemaps(fixture);
    const server = fetchServer(fixture);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      });
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('no source map'));
    } finally {
      warn.mockRestore();
    }
    const requests = server.calls.filter((call) => call.url.pathname.includes('/requestUploadUrl/production'));
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      const platform = request.url.searchParams.get('platform') as 'ios' | 'android';
      const body = JSON.parse(request.init.body as string) as { files: { path: string }[]; sourcemap: unknown };
      // eoas 3.2.6 SourcemapUploadItem: path and base64url SHA-256, outside `files`.
      expect(body.sourcemap).toEqual({
        path: maps[platform].path,
        hash: createHash('sha256').update(maps[platform].bytes).digest('base64url'),
      });
      expect(body.files.map((file) => file.path)).not.toContain(maps[platform].path);
    }
    // The staging publish already stored this map, so the lease asks for the bundle only.
    const puts = server.calls.filter((call) => call.init.method === 'PUT');
    expect(puts).toHaveLength(2);
    expect(puts.every((call) => call.url.pathname.endsWith('/bundle'))).toBe(true);
  });

  it('uploads the bundle and the source map when the lease asks for both', async () => {
    const fixture = stageFixture();
    const maps = writeSourcemaps(fixture);
    const server = fetchServer(fixture);
    const sourcemapFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (url.pathname.includes('/requestUploadUrl/production')) {
        const platform = url.searchParams.get('platform') as 'ios' | 'android';
        return Response.json({
          updateId: platform === 'ios' ? 101 : 102,
          // What a 3.2.6 server answers for a bundle and a map it has never seen.
          // The map (requestSourcemapUpload) is an ordinary upload request whose
          // filePath is the path the publish named, appended after the files.
          uploadRequests: [
            {
              requestUploadUrl: `https://bucket.example/${platform}/bundle`,
              fileName: 'main.hbc',
              filePath: `_expo/static/js/${platform}/main.hbc`,
            },
            {
              requestUploadUrl: `https://sourcemaps.example/${platform}/map`,
              fileName: 'main.hbc.map',
              filePath: maps[platform].path,
              originalFileName: maps[platform].path,
              hash: createHash('sha256').update(maps[platform].bytes).digest('base64url'),
            },
          ],
        });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: sourcemapFetch,
    });
    const puts = server.calls.filter((call) => call.init.method === 'PUT');
    expect(puts).toHaveLength(4);
    for (const platform of ['ios', 'android'] as const) {
      const upload = puts.find((call) => call.url.pathname === `/${platform}/map`);
      expect(Buffer.from(upload?.init.body as Buffer)).toEqual(maps[platform].bytes);
      expect(upload?.init.headers).toMatchObject({ 'Content-Type': 'application/json' });
      expect(upload?.init.redirect).toBe('error');
      const bundle = puts.find((call) => call.url.pathname === `/${platform}/bundle`);
      expect(Buffer.from(bundle?.init.body as Buffer)).toEqual(
        readFileSync(join(fixture.root, platform, `_expo/static/js/${platform}/main.hbc`)),
      );
    }
    expect(server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/production'))).toHaveLength(
      2,
    );
  });

  it('fails the promote when the server refuses to finalize an update that named a source map', async () => {
    // A 3.2.6 server answers 400 at finalize when the update names a map its
    // store does not hold. Source-map storage is part of publishing once it is
    // on: the promote stops there and never reports a release that did not land.
    const fixture = stageFixture();
    writeSourcemaps(fixture);
    const server = fetchServer(fixture, { ios: 400 });
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      }),
    ).rejects.toThrow();
    // iOS goes first, so nothing of Android's was finalized behind the failure.
    const finalized = server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/production'));
    expect(finalized.map((call) => call.url.searchParams.get('platform'))).toEqual(['ios']);
  });

  it('verifies without uploading when the server says production already has these files', async () => {
    // Since xprem 3.2.0 "no changes" is a 406 on requestUploadUrl, before any upload.
    const fixture = stageFixture();
    const server = fetchServer(fixture, {}, { ios: 406, android: 406 });
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: server.fetchImpl,
    });
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
    expect(server.calls.some((call) => call.url.pathname.includes('/markUpdateAsUploaded/'))).toBe(false);
    // The served manifest is still checked against the staged export.
    expect(server.calls.filter((call) => call.url.pathname === '/manifest').length).toBeGreaterThanOrEqual(4);
  });

  it('refuses when requestUploadUrl reports an active rollout', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture, {}, { ios: 409 });
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      }),
    ).rejects.toThrow('active rollout');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });

  it('uploads hash-named assets with the MIME type in Expo metadata', async () => {
    const fixture = stageFixture();
    const androidMetadataPath = join(fixture.androidExport, 'metadata.json');
    const androidMetadata = JSON.parse(readFileSync(androidMetadataPath, 'utf8')) as {
      fileMetadata: { android: { assets: { ext: string }[] } };
    };
    androidMetadata.fileMetadata.android.assets[0].ext = 'xml';
    writeFileSync(androidMetadataPath, JSON.stringify(androidMetadata));
    const server = fetchServer(fixture);
    const assetPath = `assets/${EXPORT_ASSET_HASH}`;
    const assetFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (url.pathname.includes('/requestUploadUrl/production')) {
        return Response.json({
          updateId: url.searchParams.get('platform') === 'ios' ? 101 : 102,
          uploadRequests: [
            {
              requestUploadUrl: `https://bucket.example/${url.searchParams.get('platform')}/asset`,
              fileName: EXPORT_ASSET_HASH,
              filePath: assetPath,
            },
          ],
        });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: assetFetch,
    });
    const uploads = server.calls.filter((call) => call.init.method === 'PUT');
    expect(uploads).toHaveLength(2);
    for (const upload of uploads) {
      expect(upload.init.headers).toMatchObject({
        'Content-Type': upload.url.pathname.includes('/ios/') ? 'image/png' : 'application/xml',
      });
      expect(Buffer.from(upload.init.body as Buffer)).toEqual(Buffer.from([1, 2, 3]));
    }
  });

  it('rejects a server request for an undeclared file before any upload', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const maliciousFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (url.pathname.includes('/requestUploadUrl/production') && url.searchParams.get('platform') === 'android') {
        return Response.json({
          updateId: 102,
          uploadRequests: [
            {
              requestUploadUrl: 'https://bucket.example/evil',
              fileName: 'secret',
              filePath: '../secret',
            },
          ],
        });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: maliciousFetch,
      }),
    ).rejects.toThrow('not an exported file');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });

  it('rejects duplicate server upload paths before any PUT', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const duplicateFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (url.pathname.includes('/requestUploadUrl/production') && url.searchParams.get('platform') === 'android') {
        const filePath = '_expo/static/js/android/main.hbc';
        const item = { requestUploadUrl: 'https://bucket.example/android/bundle', fileName: 'main.hbc', filePath };
        return Response.json({ updateId: 102, uploadRequests: [item, item] });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: duplicateFetch,
      }),
    ).rejects.toThrow('Duplicate upload request');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });

  it('retries transient request, PUT, and finalize failures', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const failures = { request: 0, upload: 0, finalize: 0 };
    const retryingFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (
        url.pathname.includes('/requestUploadUrl/production') &&
        url.searchParams.get('platform') === 'ios' &&
        failures.request++ === 0
      ) {
        return new Response('throttled', { status: 429, headers: { 'Retry-After': '0.001' } });
      }
      if (url.hostname === 'bucket.example' && url.pathname.includes('/ios/') && failures.upload++ === 0) {
        return new Response('slow down', { status: 503, headers: { 'Retry-After': '0.001' } });
      }
      if (
        url.pathname.includes('/markUpdateAsUploaded/production') &&
        url.searchParams.get('platform') === 'ios' &&
        failures.finalize++ === 0
      ) {
        return new Response('gateway', { status: 503, headers: { 'Retry-After': '0.001' } });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: retryingFetch,
    });
    expect(failures).toEqual({ request: 2, upload: 2, finalize: 2 });
  });

  it('accepts a duplicate only when production serves the exact archived bundle', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture, { ios: 406 });
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: server.fetchImpl,
    });
    expect(server.calls.filter((call) => call.url.pathname === '/manifest')).toHaveLength(6);
  });

  it('verifies the signed multipart manifest served in production', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture);
    const multipartFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const response = await server.fetchImpl(input, init);
      if (requestUrl(input).pathname !== '/manifest') {
        return response;
      }
      const manifestJson = await response.text();
      const boundary = 'xprem-test-boundary';
      return new Response(
        `--${boundary}\r\nexpo-part-type: manifest\r\ncontent-type: application/json\r\n\r\n${manifestJson}\r\n` +
          `--${boundary}\r\nexpo-part-type: signature\r\n\r\nsignature\r\n--${boundary}--\r\n`,
        { headers: { 'Content-Type': `multipart/mixed; boundary=${boundary}` } },
      );
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      receiptPath: fixture.receiptPath,
      iosExport: fixture.iosExport,
      androidExport: fixture.androidExport,
      manifestUrl: 'https://updates.example/manifest',
      token: 'test-token',
      fetchImpl: multipartFetch,
    });
  });

  it('rejects a duplicate whose production manifest serves different bytes', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture, { ios: 406 });
    const wrongManifestFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      if (url.pathname === '/manifest' && new Headers(init.headers).get('expo-platform') === 'ios') {
        const expoClient = JSON.parse(readFileSync(join(fixture.iosExport, 'expoConfig.json'), 'utf8')) as unknown;
        return Response.json({
          id: BASELINE_IDS.ios,
          runtimeVersion: RUNTIME,
          launchAsset: { hash: 'different' },
          assets: [],
          extra: { branch: 'production', expoClient },
        });
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: wrongManifestFetch,
        verificationDelaysMs: [],
      }),
    ).rejects.toThrow('production bundle hash differs');
  });

  it('fails closed when production has an active rollout', async () => {
    const fixture = stageFixture();
    const server = fetchServer(fixture, { ios: 409 });
    await expect(
      promoteArchivedOta({
        receiptPath: fixture.receiptPath,
        iosExport: fixture.iosExport,
        androidExport: fixture.androidExport,
        manifestUrl: 'https://updates.example/manifest',
        token: 'test-token',
        fetchImpl: server.fetchImpl,
      }),
    ).rejects.toThrow('active rollout');
    expect(
      server.calls.some((call) => call.url.searchParams.get('platform') === 'android' && call.init.method === 'PUT'),
    ).toBe(false);
  });
});

// --- Branch targets and rollout mode -------------------------------------------

type Platform = 'ios' | 'android';
const LEASE_IDS: Record<Platform, number> = { ios: 101, android: 102 };

/** The fetchServer above, for any target branch, with the rollout echo a 3.2 server sends. */
function branchServer(
  fixture: ReturnType<typeof stageFixture>,
  branch: string,
  behaviour: {
    echoRollout?: boolean;
    requestStatus?: Partial<Record<Platform, number>>;
    finalizeStatus?: Partial<Record<Platform, number>>;
    onFinalize?: (platform: Platform) => void;
    onRequest?: (platform: Platform) => void;
  } = {},
) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = requestUrl(input);
    calls.push({ url, init });
    const platform = (url.searchParams.get('platform') ?? new Headers(init.headers).get('expo-platform')) as Platform;
    if (url.pathname === `/${APP_ID}/requestUploadUrl/${branch}`) {
      behaviour.onRequest?.(platform);
      const status = behaviour.requestStatus?.[platform];
      if (status !== undefined) {
        return new Response('', { status });
      }
      const rolloutPercentage = url.searchParams.get('rolloutPercentage');
      return Response.json({
        updateId: LEASE_IDS[platform],
        ...(rolloutPercentage !== null && behaviour.echoRollout !== false
          ? { rolloutPercentage: Number(rolloutPercentage) }
          : {}),
        uploadRequests: [
          {
            requestUploadUrl: `https://bucket.example/${platform}/bundle`,
            fileName: 'main.hbc',
            filePath: `_expo/static/js/${platform}/main.hbc`,
          },
        ],
      });
    }
    if (url.pathname === `/${APP_ID}/markUpdateAsUploaded/${branch}`) {
      behaviour.onFinalize?.(platform);
      return new Response('', { status: behaviour.finalizeStatus?.[platform] ?? 200 });
    }
    if (url.pathname === '/manifest') {
      const headers = new Headers(init.headers);
      const expoClient = JSON.parse(readFileSync(join(fixture.root, platform, 'expoConfig.json'), 'utf8')) as unknown;
      return Response.json({
        id: BASELINE_IDS[platform],
        runtimeVersion: headers.get('expo-runtime-version') ?? RUNTIME,
        launchAsset: { hash: Buffer.from(fixture.hashes[platform], 'hex').toString('base64url') },
        assets: [
          {
            hash: createHash('sha256')
              .update(Buffer.from([1, 2, 3]))
              .digest('base64url'),
          },
        ],
        // The server names the branch it served: the channel's own for an empty header.
        extra: { branch: headers.get('xprem-branch') || 'production', expoClient },
      });
    }
    if (url.hostname === 'bucket.example') {
      return new Response('', { status: 200 });
    }
    throw new Error(`Unexpected request: ${init.method ?? 'GET'} ${url.href}`);
  }) as unknown as typeof fetch;
  const manifestCalls = () => calls.filter((call) => call.url.pathname === '/manifest');
  return { fetchImpl, calls, manifestCalls };
}

/** The numeric ids of the updates the fixture's baselines are, as the server would number them. */
const CONTROL_IDS: Record<Platform, number> = { ios: 91, android: 92 };

interface LiveRollout {
  updateId: number;
  commitHash: string;
  percentage: number;
  /** The update this rollout replaced. Defaults to the platform's staged baseline. */
  controlUpdateId?: number | null;
}

/**
 * The admin API as rollout mode reads it. `live` is what each platform is rolling
 * out. Update 91 and 92 are the staged baselines; `otherUpdates` names any more.
 */
function rolloutReader(live: Partial<Record<Platform, LiveRollout>>, otherUpdates: Record<number, string | null> = {}) {
  const reads: string[] = [];
  const updateUUIDs: Record<number, string | null> = {
    [CONTROL_IDS.ios]: BASELINE_IDS.ios,
    [CONTROL_IDS.android]: BASELINE_IDS.android,
    ...otherUpdates,
  };
  const reader: RolloutReader = {
    getUpdateRollout: async (branch, runtimeVersion) => {
      reads.push(`rollout ${branch} ${runtimeVersion}`);
      const updates = (['ios', 'android'] as const).flatMap((platform) => {
        const update = live[platform];
        return update
          ? [
              {
                updateId: update.updateId,
                controlUpdateId: update.controlUpdateId === undefined ? CONTROL_IDS[platform] : update.controlUpdateId,
                platform,
                percentage: update.percentage,
                createdAt: null,
              },
            ]
          : [];
      });
      return { active: updates.length > 0, updates };
    },
    getUpdateDetails: async (_branch, _runtimeVersion, updateId) => {
      reads.push(`details ${updateId}`);
      const update = Object.values(live).find((candidate) => candidate?.updateId === updateId);
      return {
        updateId,
        updateUUID: updateUUIDs[Number(updateId)] ?? null,
        commitHash: update?.commitHash ?? null,
        platform: null,
      };
    },
  };
  return { reader, reads, live };
}

const rolloutReceiptPath = (fixture: ReturnType<typeof stageFixture>): string => join(fixture.root, 'rollout.json');

/** What an earlier run of this promotion leaves behind: the update ids it was leased. */
function writeRolloutReceipt(
  fixture: ReturnType<typeof stageFixture>,
  updateIds: Partial<Record<Platform, string>>,
  overrides: {
    branch?: string;
    commitHash?: string;
    baselineUpdateIds?: Partial<Record<Platform, string | null>>;
  } = {},
): void {
  writeFileSync(
    rolloutReceiptPath(fixture),
    JSON.stringify({
      branch: 'production',
      commitHash: COMMIT,
      updateIds,
      // The update each rollout replaced: the staged baseline, as the first run recorded it.
      baselineUpdateIds: BASELINE_IDS,
      unchangedPlatforms: {},
      ...overrides,
    }),
  );
}

function promoteOptions(fixture: ReturnType<typeof stageFixture>, fetchImpl: typeof fetch) {
  return {
    receiptPath: fixture.receiptPath,
    iosExport: fixture.iosExport,
    androidExport: fixture.androidExport,
    manifestUrl: 'https://updates.example/manifest',
    token: 'test-token',
    fetchImpl,
    verificationDelaysMs: [],
  };
}

describe('stable promotion platform selection', () => {
  it.each(['ios', 'android'] as const)('captures only the selected %s baseline', async (platform) => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const excluded = platform === 'ios' ? 'android' : 'ios';
    await expect(
      captureProductionBaseline({
        manifestUrl: 'https://updates.example/manifest',
        appId: APP_ID,
        runtimeVersions: { ios: RUNTIME, android: RUNTIME },
        selectedPlatforms: [platform],
        fetchImpl: server.fetchImpl,
      }),
    ).resolves.toEqual({ [platform]: BASELINE_IDS[platform], [excluded]: null });
    expect(server.manifestCalls().map((call) => new Headers(call.init.headers).get('expo-platform'))).toEqual([
      platform,
    ]);
  });

  it.each(['ios', 'android'] as const)(
    'publishes and recovers %s without querying or writing its sibling',
    async (platform) => {
      const fixture = stageFixture();
      const receipt = parseStageReceipt(JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as unknown);
      receipt.platforms.android.runtimeVersion = 'd'.repeat(40);
      writeFileSync(fixture.receiptPath, JSON.stringify(receipt));
      const excluded = platform === 'ios' ? 'android' : 'ios';
      const admin = rolloutReader({
        [excluded]: { updateId: 999, commitHash: 'f'.repeat(40), percentage: 25 },
      });
      const server = branchServer(fixture, 'production', {
        onFinalize: (finalizedPlatform) => {
          admin.live[finalizedPlatform] = {
            updateId: LEASE_IDS[finalizedPlatform],
            commitHash: COMMIT,
            percentage: 5,
          };
        },
      });
      const options = {
        ...promoteOptions(fixture, server.fetchImpl),
        selectedPlatforms: [platform],
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      };
      await promoteArchivedOta(options);
      const firstPublication = [...server.calls];
      await promoteArchivedOta(options);
      // A retry adopts only its leased canary; it neither republishes nor probes manifests.
      expect(server.calls).toEqual(firstPublication);
      expect(admin.reads.some((read) => read.includes(receipt.platforms[excluded].runtimeVersion))).toBe(false);
      expect(admin.reads).not.toContain('details 999');
      expect(
        server.calls.every(
          (call) =>
            call.url.searchParams.get('platform') === platform ||
            new Headers(call.init.headers).get('expo-platform') === platform ||
            call.url.pathname === `/${platform}/bundle`,
        ),
      ).toBe(true);
      expect(server.calls.filter((call) => call.init.method === 'PUT')).toHaveLength(1);
      expect(server.calls.filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/'))).toHaveLength(1);
      expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8')).updateIds).toEqual({
        [platform]: String(LEASE_IDS[platform]),
      });
      expect(admin.live[excluded]?.percentage).toBe(25);
    },
  );

  it.each(['ios', 'android'] as const)(
    'refuses a changed %s baseline before creating a scoped lease',
    async (platform) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production');
      const changedHead = vi.fn<typeof fetch>(async (input, init) => {
        const response = await server.fetchImpl(input, init);
        if (requestUrl(input).pathname !== '/manifest') {
          return response;
        }
        return Response.json({ ...((await response.json()) as object), id: '99999999-9999-9999-9999-999999999999' });
      });
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, changedHead),
          selectedPlatforms: [platform],
          rollout: {
            percentage: 5,
            receiptPath: rolloutReceiptPath(fixture),
            connect: async () => rolloutReader({}).reader,
          },
        }),
      ).rejects.toThrow(`${platform} production update changed since staging began`);
      expect(server.calls).toHaveLength(1);
      expect(server.calls[0].url.pathname).toBe('/manifest');
    },
  );

  it.each([[], ['ios', 'ios'], ['windows'], null])(
    'rejects invalid platform selection %j before any request',
    async (selection) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production');
      const connect = vi.fn(async () => rolloutReader({}).reader);
      const selectedPlatforms = selection as unknown as readonly Platform[];
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, server.fetchImpl),
          selectedPlatforms,
          rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect },
        }),
      ).rejects.toThrow('nonempty, unique list');
      await expect(
        captureProductionBaseline({
          manifestUrl: 'https://updates.example/manifest',
          appId: APP_ID,
          runtimeVersions: { ios: RUNTIME, android: RUNTIME },
          selectedPlatforms,
          fetchImpl: server.fetchImpl,
        }),
      ).rejects.toThrow('nonempty, unique list');
      expect(connect).not.toHaveBeenCalled();
      expect(server.calls).toEqual([]);
    },
  );

  it.each(['lease', 'unchanged'] as const)(
    'rejects an excluded platform %s in a recovered receipt before connecting',
    async (recordKind) => {
      const fixture = stageFixture();
      writeFileSync(
        rolloutReceiptPath(fixture),
        JSON.stringify({
          branch: 'production',
          commitHash: COMMIT,
          updateIds: recordKind === 'lease' ? { android: '102' } : {},
          baselineUpdateIds: BASELINE_IDS,
          unchangedPlatforms: recordKind === 'unchanged' ? { android: BASELINE_IDS.android } : {},
        }),
      );
      const server = branchServer(fixture, 'production');
      const connect = vi.fn(async () => rolloutReader({}).reader);
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, server.fetchImpl),
          selectedPlatforms: ['ios'],
          rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect },
        }),
      ).rejects.toThrow('excluded android');
      expect(connect).not.toHaveBeenCalled();
      expect(server.calls).toEqual([]);
    },
  );

  it.each(['immediate', 'other-branch', 'unlock'] as const)('refuses scoped %s publication', async (mode) => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const connect = vi.fn(async () => rolloutReader({}).reader);
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        selectedPlatforms: ['ios'],
        ...(mode === 'other-branch' ? { branch: 'pr-beta' } : {}),
        ...(mode !== 'immediate'
          ? { rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect } }
          : {}),
        ...(mode === 'unlock' ? { unlockAuthorization: { receipt: {}, proof: unlockProof } } : {}),
      }),
    ).rejects.toThrow(mode === 'unlock' ? 'Unlock authorization' : 'production rollouts');
    expect(connect).not.toHaveBeenCalled();
    expect(server.calls).toEqual([]);
  });
});

describe('promotion to a named branch', () => {
  it.each(['pr-beta', 'pr-stable-candidate'])(
    'captures null for verified empty %s runtimes without borrowing production UUIDs',
    async (branch) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production');
      const { reader } = emptyTargetReader(branch);
      const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        headers.set('xprem-branch', '');
        return server.fetchImpl(input, { ...init, headers });
      }) as unknown as typeof fetch;
      await expect(
        captureProductionBaseline({
          manifestUrl: 'https://updates.example/manifest',
          appId: APP_ID,
          runtimeVersions: { ios: RUNTIME, android: RUNTIME },
          branch,
          fetchImpl: fallbackFetch,
          emptyBranchReader: reader,
        }),
      ).resolves.toEqual({ ios: null, android: null });
      expect(reader.getRuntimeVersions).toHaveBeenCalledWith(branch);
      expect(server.calls.every((call) => (call.init.method ?? 'GET') === 'GET')).toBe(true);
    },
  );

  it.each([
    'existing-runtime',
    'unprotected',
    'missing-branch',
    'surfing-off',
    'different-pattern',
    'different-mapping',
    'channel-rollout',
    'admin-unavailable',
  ])('refuses empty beta capture for %s', async (scenario) => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const { reader, target, channel } = emptyTargetReader();
    if (scenario === 'existing-runtime') {
      vi.mocked(reader.getRuntimeVersions).mockResolvedValue([RUNTIME]);
    }
    if (scenario === 'unprotected') {
      target.protected = false;
    }
    if (scenario === 'missing-branch') {
      vi.mocked(reader.getBranches).mockResolvedValue([]);
    }
    if (scenario === 'surfing-off') {
      channel.branchSurfing = { enabled: false, pattern: 'pr-*' };
    }
    if (scenario === 'different-pattern') {
      channel.branchSurfing = { enabled: true, pattern: 'pr-6*' };
    }
    if (scenario === 'different-mapping') {
      channel.branchName = 'another-branch';
    }
    if (scenario === 'channel-rollout') {
      channel.rollout = { percentage: 5, rolloutBranchName: 'other' };
    }
    if (scenario === 'admin-unavailable') {
      vi.mocked(reader.getRuntimeVersions).mockRejectedValue(new Error('Admin unavailable'));
    }
    const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('xprem-branch', '');
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await expect(
      captureProductionBaseline({
        manifestUrl: 'https://updates.example/manifest',
        appId: APP_ID,
        runtimeVersions: { ios: RUNTIME, android: RUNTIME },
        branch: 'pr-beta',
        fetchImpl: fallbackFetch,
        emptyBranchReader: reader,
      }),
    ).rejects.toThrow();
    expect(server.calls.every((call) => (call.init.method ?? 'GET') === 'GET')).toBe(true);
  });

  it('rejects authenticated empty-target login outside main before making any request', async () => {
    vi.stubEnv('GITHUB_REF', 'refs/heads/feature');
    await expect(connectEmptyBranchReader('https://updates.example/manifest', APP_ID)).rejects.toThrow(
      'only runs from main',
    );
  });

  it.each([false, true])(
    'verifies authenticated no-update baselines against runtime inventory (existing=%s)',
    async (existing) => {
      const { reader } = emptyTargetReader();
      vi.mocked(reader.getRuntimeVersions).mockResolvedValue(existing ? [RUNTIME] : []);
      const fetchImpl = vi.fn(
        async () =>
          new Response(
            '--boundary\r\nexpo-part-type: directive\r\ncontent-type: application/json\r\n\r\n' +
              '{"type":"noUpdateAvailable"}\r\n--boundary--\r\n',
            { headers: { 'Content-Type': 'multipart/mixed; boundary=boundary' } },
          ),
      ) as unknown as typeof fetch;
      const capture = captureProductionBaseline({
        manifestUrl: 'https://updates.example/manifest',
        appId: APP_ID,
        runtimeVersions: { ios: RUNTIME, android: RUNTIME },
        branch: 'pr-beta',
        fetchImpl,
        emptyBranchReader: reader,
      });
      if (existing) {
        await expect(capture).rejects.toThrow('already has runtime');
      } else {
        await expect(capture).resolves.toEqual({ ios: null, android: null });
      }
      expect(reader.getRuntimeVersions).toHaveBeenCalledWith('pr-beta');
    },
  );

  it('rejects a no-update fallback hiding an existing runtime before requesting any lease', async () => {
    const fixture = stageFixture();
    const receipt = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      fixture.receiptPath,
      JSON.stringify({ ...receipt, baselineProductionUpdateIds: { ios: null, android: null } }),
    );
    const server = branchServer(fixture, 'pr-beta');
    const { reader } = emptyTargetReader();
    vi.mocked(reader.getRuntimeVersions).mockResolvedValue([RUNTIME]);
    const noUpdateFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (requestUrl(input).pathname === '/manifest') {
        return new Response(
          '--boundary\r\nexpo-part-type: directive\r\ncontent-type: application/json\r\n\r\n' +
            '{"type":"noUpdateAvailable"}\r\n--boundary--\r\n',
          { headers: { 'Content-Type': 'multipart/mixed; boundary=boundary' } },
        );
      }
      return server.fetchImpl(input, init);
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({ ...promoteOptions(fixture, noUpdateFetch), branch: 'pr-beta', emptyBranchReader: reader }),
    ).rejects.toThrow('already has runtime');
    expect(server.calls.some((call) => call.url.pathname.includes('requestUploadUrl'))).toBe(false);
  });

  it.each(['runtime', 'app', 'channel', 'uuid', 'other-branch'])(
    'rejects malformed or unrelated %s fallback before trusting an empty runtime',
    async (field) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production');
      const { reader } = emptyTargetReader();
      const badFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        headers.set('xprem-branch', '');
        const response = await server.fetchImpl(input, { ...init, headers });
        const manifest = (await response.json()) as {
          id: string;
          runtimeVersion: string;
          extra: { branch: string; expoClient: { updates: { requestHeaders: Record<string, string> } } };
        };
        if (field === 'runtime') {
          manifest.runtimeVersion = 'c'.repeat(40);
        }
        if (field === 'app') {
          manifest.extra.expoClient.updates.requestHeaders['expo-app-id'] = '11111111-1111-4111-8111-111111111111';
        }
        if (field === 'channel') {
          manifest.extra.expoClient.updates.requestHeaders['expo-channel-name'] = 'other';
        }
        if (field === 'uuid') {
          manifest.id = 'not-a-native-uuid';
        }
        if (field === 'other-branch') {
          manifest.extra.branch = 'pr-other';
        }
        return Response.json(manifest);
      }) as unknown as typeof fetch;
      await expect(
        captureProductionBaseline({
          manifestUrl: 'https://updates.example/manifest',
          appId: APP_ID,
          runtimeVersions: { ios: RUNTIME, android: RUNTIME },
          branch: 'pr-beta',
          fetchImpl: badFetch,
          emptyBranchReader: reader,
        }),
      ).rejects.toThrow();
      expect(reader.getRuntimeVersions).not.toHaveBeenCalled();
    },
  );

  it('bootstraps beta but still requires its exact branch and bytes after publication', async () => {
    const fixture = stageFixture();
    const receipt = parseStageReceipt(JSON.parse(readFileSync(fixture.receiptPath, 'utf8')));
    const androidRuntime = 'c'.repeat(40);
    writeFileSync(
      fixture.receiptPath,
      JSON.stringify({
        ...receipt,
        platforms: { ...receipt.platforms, android: { ...receipt.platforms.android, runtimeVersion: androidRuntime } },
        baselineProductionUpdateIds: { ios: null, android: null },
      }),
    );
    const published = new Set<string>();
    const server = branchServer(fixture, 'pr-beta', { onFinalize: (platform) => published.add(platform) });
    const { reader } = emptyTargetReader();
    // xprem exposes checked runtimes after finalize, never for pending upload leases.
    vi.mocked(reader.getRuntimeVersions).mockImplementation(async () => [
      ...(published.has('ios') ? [RUNTIME] : []),
      ...(published.has('android') ? [androidRuntime] : []),
    ]);
    const bootstrapFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (requestUrl(input).pathname === '/manifest' && !published.has(headers.get('expo-platform') ?? '')) {
        headers.set('xprem-branch', '');
      }
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await promoteArchivedOta({
      ...promoteOptions(fixture, bootstrapFetch),
      branch: 'pr-beta',
      emptyBranchReader: reader,
    });
    expect(published).toEqual(new Set(['ios', 'android']));
    expect(reader.getRuntimeVersions).toHaveBeenCalledTimes(4);
  });

  it('refuses an ambiguous shared runtime after the first platform finalizes', async () => {
    const fixture = stageFixture();
    const receipt = parseStageReceipt(JSON.parse(readFileSync(fixture.receiptPath, 'utf8')));
    writeFileSync(
      fixture.receiptPath,
      JSON.stringify({ ...receipt, baselineProductionUpdateIds: { ios: null, android: null } }),
    );
    const published = new Set<string>();
    const server = branchServer(fixture, 'pr-beta', { onFinalize: (platform) => published.add(platform) });
    const { reader } = emptyTargetReader();
    vi.mocked(reader.getRuntimeVersions).mockImplementation(async () => (published.size ? [RUNTIME] : []));
    const bootstrapFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (requestUrl(input).pathname === '/manifest' && !published.has(headers.get('expo-platform') ?? '')) {
        headers.set('xprem-branch', '');
      }
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({ ...promoteOptions(fixture, bootstrapFetch), branch: 'pr-beta', emptyBranchReader: reader }),
    ).rejects.toThrow('already has runtime');
    expect(published).toEqual(new Set(['ios']));
    expect(
      server.calls.some((call) => call.url.hostname === 'bucket.example' && call.url.pathname.includes('android')),
    ).toBe(false);
  });

  it('refuses a hidden beta head that arrives after empty capture before any lease', async () => {
    const fixture = stageFixture();
    const receipt = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      fixture.receiptPath,
      JSON.stringify({ ...receipt, baselineProductionUpdateIds: { ios: null, android: null } }),
    );
    const server = branchServer(fixture, 'pr-beta');
    const { reader } = emptyTargetReader();
    vi.mocked(reader.getRuntimeVersions).mockResolvedValue([RUNTIME]);
    const hiddenFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('xprem-branch', '');
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({ ...promoteOptions(fixture, hiddenFetch), branch: 'pr-beta', emptyBranchReader: reader }),
    ).rejects.toThrow('already has runtime');
    expect(server.calls.some((call) => call.url.pathname.includes('requestUploadUrl'))).toBe(false);
  });

  it('refuses continued production fallback after beta finalize even with an empty-target reader', async () => {
    const fixture = stageFixture();
    const receipt = JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(
      fixture.receiptPath,
      JSON.stringify({ ...receipt, baselineProductionUpdateIds: { ios: null, android: null } }),
    );
    const server = branchServer(fixture, 'pr-beta');
    const { reader } = emptyTargetReader();
    const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('xprem-branch', '');
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, fallbackFetch),
        branch: 'pr-beta',
        emptyBranchReader: reader,
        verificationDelaysMs: [],
      }),
    ).rejects.toThrow('ios manifest is not from the pr-beta branch.');
  });
  it.each(['production', 'pr-beta', 'pr-staging'])(
    'always probes through the production channel when targeting %s',
    async (branch) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, branch);
      await promoteArchivedOta({ ...promoteOptions(fixture, server.fetchImpl), branch });

      const probes = server.manifestCalls().map((call) => new Headers(call.init.headers));
      expect(probes.length).toBeGreaterThan(0);
      for (const headers of probes) {
        // The channel is baked into every binary. Only the branch header moves.
        expect(headers.get('expo-channel-name')).toBe('production');
        expect(headers.get('xprem-branch')).toBe(branch === 'production' ? '' : branch);
      }
      const controlPaths = server.calls
        .map((call) => call.url.pathname)
        .filter((pathname) => pathname.startsWith(`/${APP_ID}/`));
      expect(new Set(controlPaths)).toEqual(
        new Set([`/${APP_ID}/requestUploadUrl/${branch}`, `/${APP_ID}/markUpdateAsUploaded/${branch}`]),
      );
    },
  );

  it('sends no rollout parameter and makes no admin call unless asked', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    await promoteArchivedOta(promoteOptions(fixture, server.fetchImpl));
    const leaseRequests = server.calls.filter((call) => call.url.pathname.includes('/requestUploadUrl/'));
    expect(leaseRequests).toHaveLength(2);
    for (const call of leaseRequests) {
      expect([...call.url.searchParams.keys()].sort()).toEqual([
        'commitHash',
        'platform',
        'publishGroup',
        'runtimeVersion',
      ]);
    }
    expect(server.calls.some((call) => call.url.pathname.startsWith('/api/'))).toBe(false);
  });

  it('refuses a manifest served from a branch other than the target', async () => {
    const fixture = stageFixture();
    // A server with surfing off answers a pinned request with the channel's own branch.
    const server = branchServer(fixture, 'pr-beta');
    const surfingOff = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('xprem-branch', '');
      return server.fetchImpl(input, { ...init, headers });
    }) as unknown as typeof fetch;
    await expect(promoteArchivedOta({ ...promoteOptions(fixture, surfingOff), branch: 'pr-beta' })).rejects.toThrow(
      'ios manifest is not from the pr-beta branch.',
    );
  });

  it('captures the baseline of the branch it is told to', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'pr-beta');
    await expect(
      captureProductionBaseline({
        manifestUrl: 'https://updates.example/manifest',
        appId: APP_ID,
        runtimeVersions: { ios: RUNTIME, android: RUNTIME },
        branch: 'pr-beta',
        fetchImpl: server.fetchImpl,
      }),
    ).resolves.toEqual(BASELINE_IDS);
    for (const call of server.manifestCalls()) {
      const headers = new Headers(call.init.headers);
      expect(headers.get('expo-channel-name')).toBe('production');
      expect(headers.get('xprem-branch')).toBe('pr-beta');
    }
  });

  it('parses --branch and --rollout-percentage, and keeps the old defaults', () => {
    const paths = ['--receipt', 'r.json', '--ios-export', 'ios', '--android-export', 'android'];
    expect(parsePromoteArgs(paths)).toEqual({
      receipt: 'r.json',
      iosExport: 'ios',
      androidExport: 'android',
      branch: 'production',
      rolloutPercentage: null,
      rolloutReceipt: null,
      verifyEmptyTarget: false,
    });
    const rollout = ['--rollout-percentage', '5', '--rollout-receipt', 'rollout.json'];
    expect(parsePromoteArgs([...paths, '--branch', 'pr-beta', ...rollout])).toMatchObject({
      branch: 'pr-beta',
      rolloutPercentage: 5,
      rolloutReceipt: 'rollout.json',
    });
    expect(() => parsePromoteArgs([...paths, '--rollout-percentage', '100'])).toThrow('whole number from 1 to 99');
    expect(() => parsePromoteArgs([...paths, '--rollout-percentage', '2.5'])).toThrow('whole number from 1 to 99');
    // A rollout with no receipt could not recognise itself on a re-run.
    expect(() => parsePromoteArgs([...paths, '--rollout-percentage', '5'])).toThrow('go together');
    expect(() => parsePromoteArgs([...paths, '--rollout-receipt', 'rollout.json'])).toThrow('go together');
    expect(() => parsePromoteArgs([...paths, '--branch', '../production'])).toThrow('Invalid branch name');
    expect(() => parsePromoteArgs([...paths, '--branch'])).toThrow('--branch needs a value.');
    expect(() => parsePromoteArgs(['--receipt'])).toThrow('--receipt needs a path.');
    const capture = ['--capture-baseline', '--app-id', APP_ID, '--ios-runtime', RUNTIME, '--android-runtime', RUNTIME];
    expect(parseCaptureArgs([...capture, '--out', 'b.json']).branch).toBe('production');
    expect(parseCaptureArgs([...capture, '--out', 'b.json', '--branch', 'pr-beta']).branch).toBe('pr-beta');
    // A branch name goes into a URL path: anything that could leave it is refused.
    for (const invalid of ['../production', 'pr beta', 'pr-beta/x', '-pr-beta', 'pr-beta?x=1']) {
      expect(() => parseCaptureArgs([...capture, '--out', 'b.json', '--branch', invalid]), invalid).toThrow(
        'Invalid branch name',
      );
    }
    expect(() => parseCaptureArgs([...capture, '--out', 'b.json', '--branch'])).toThrow('--branch needs a value.');
  });
});

describe('promotion as a rollout', () => {
  it('asks for the percentage and confirms through the rollout, not the manifest', async () => {
    const fixture = stageFixture();
    const admin = rolloutReader({});
    const server = branchServer(fixture, 'production', {
      onFinalize: (platform) => {
        admin.live[platform] = { updateId: LEASE_IDS[platform], commitHash: COMMIT, percentage: 5 };
      },
    });
    const connect = vi.fn(async () => admin.reader);
    await promoteArchivedOta({
      ...promoteOptions(fixture, server.fetchImpl),
      rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect },
    });
    expect(connect).toHaveBeenCalledWith(APP_ID);
    const leaseRequests = server.calls.filter((call) => call.url.pathname.includes('/requestUploadUrl/'));
    expect(leaseRequests.map((call) => call.url.searchParams.get('rolloutPercentage'))).toEqual(['5', '5']);

    // Every manifest read is a baseline check made before that platform's finalize.
    const paths = server.calls.map((call) => call.url.pathname);
    expect(paths.lastIndexOf('/manifest')).toBeLessThan(
      paths.lastIndexOf(`/${APP_ID}/markUpdateAsUploaded/production`),
    );
    expect(admin.reads.filter((read) => read.startsWith('rollout')).length).toBeGreaterThanOrEqual(4);
    // The leased ids are on disk for a re-run to recognise.
    expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toEqual({
      branch: 'production',
      commitHash: COMMIT,
      updateIds: { ios: '101', android: '102' },
      // And the update each rollout replaced, for the re-run's baseline check.
      baselineUpdateIds: BASELINE_IDS,
      unchangedPlatforms: {},
    });
  });

  it('stops before uploading when the lease does not echo the percentage', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production', { echoRollout: false });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: {
          percentage: 5,
          receiptPath: rolloutReceiptPath(fixture),
          connect: async () => rolloutReader({}).reader,
        },
      }),
    ).rejects.toThrow('ios upload lease ignored the rollout percentage; refusing a full publish.');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
    expect(server.calls.some((call) => call.url.pathname.includes('/markUpdateAsUploaded/'))).toBe(false);
  });

  it('on a re-run with both rollouts live, checks each replaced its staged baseline and publishes nothing', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const admin = rolloutReader({
      ios: { updateId: 101, commitHash: COMMIT.toUpperCase(), percentage: 5 },
      android: { updateId: 102, commitHash: COMMIT, percentage: 10 },
    });
    writeRolloutReceipt(fixture, { ios: '101', android: '102' });
    await promoteArchivedOta({
      ...promoteOptions(fixture, server.fetchImpl),
      rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
    });
    // No manifest read, no lease, no upload: the manifest baseline check is
    // replaced, not skipped. Each platform's control update was looked up.
    expect(server.calls).toEqual([]);
    expect(admin.reads).toEqual(expect.arrayContaining(['details 101', 'details 91', 'details 102', 'details 92']));
  });

  it('on a re-run, refuses a live rollout of its own that replaced some other update', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    // Update 77 was published between staging and this rollout: the rollout is
    // this promotion's, but it is not layered on what was staged and tested.
    const admin = rolloutReader(
      { ios: { updateId: 101, commitHash: COMMIT, percentage: 5, controlUpdateId: 77 } },
      { 77: '77777777-7777-9777-6777-777777777777' },
    );
    writeRolloutReceipt(fixture, { ios: '101' });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      }),
    ).rejects.toThrow(
      `ios production rollout 101 replaced 77777777-7777-9777-6777-777777777777, not the staged baseline ${BASELINE_IDS.ios}; refusing to treat the rollout as the staged one.`,
    );
    expect(server.calls).toEqual([]);
  });

  it('on a re-run, refuses when the replaced update is missing or cannot be identified', async () => {
    for (const [controlUpdateId, message] of [
      [null, `replaced no update, not the staged baseline ${BASELINE_IDS.ios}`],
      [78, 'replaced update 78, which the server cannot identify'],
    ] as const) {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production');
      const admin = rolloutReader({ ios: { updateId: 101, commitHash: COMMIT, percentage: 5, controlUpdateId } });
      writeRolloutReceipt(fixture, { ios: '101' });
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, server.fetchImpl),
          rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
        }),
      ).rejects.toThrow(message);
    }
  });

  it('on a re-run, accepts a first-ever rollout on a runtime version: no baseline, no control', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const admin = rolloutReader({
      ios: { updateId: 101, commitHash: COMMIT, percentage: 5, controlUpdateId: null },
      android: { updateId: 102, commitHash: COMMIT, percentage: 5 },
    });
    writeRolloutReceipt(
      fixture,
      { ios: '101', android: '102' },
      { baselineUpdateIds: { ios: null, android: BASELINE_IDS.android } },
    );
    await promoteArchivedOta({
      ...promoteOptions(fixture, server.fetchImpl),
      rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
    });
    expect(server.calls).toEqual([]);
  });

  it('on a re-run with one rollout live, checks that one against its baseline and publishes the other', async () => {
    const fixture = stageFixture();
    const admin = rolloutReader({ ios: { updateId: 101, commitHash: COMMIT, percentage: 5 } });
    writeRolloutReceipt(fixture, { ios: '101' });
    const server = branchServer(fixture, 'production', {
      onFinalize: (platform) => {
        admin.live[platform] = { updateId: LEASE_IDS[platform], commitHash: COMMIT, percentage: 5 };
      },
    });
    await promoteArchivedOta({
      ...promoteOptions(fixture, server.fetchImpl),
      rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
    });
    const published = server.calls
      .filter((call) => call.url.pathname.includes('/requestUploadUrl/'))
      .map((call) => call.url.searchParams.get('platform'));
    expect(published).toEqual(['android']);
    // iOS: judged by what its rollout replaced, never by the manifest.
    expect(admin.reads).toContain('details 91');
    const manifestPlatforms = server.manifestCalls().map((call) => new Headers(call.init.headers).get('expo-platform'));
    expect(new Set(manifestPlatforms)).toEqual(new Set(['android']));
    // Android: still held to the manifest baseline before its lease and its upload.
    expect(manifestPlatforms.length).toBeGreaterThanOrEqual(2);
    // The receipt now names both, each with the update it replaced.
    expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toEqual({
      branch: 'production',
      commitHash: COMMIT,
      updateIds: { ios: '101', android: '102' },
      baselineUpdateIds: BASELINE_IDS,
      unchangedPlatforms: {},
    });
  });

  it('does not accept the commit alone as proof that a live rollout is its own', async () => {
    // Same commit, but nothing on disk says this promotion was leased update 555:
    // another export of the commit, or another run, started it.
    const sameCommit = { ios: { updateId: 555, commitHash: COMMIT, percentage: 5 } };
    for (const leaveReceipt of [
      (): void => {},
      (fixture: ReturnType<typeof stageFixture>): void => writeRolloutReceipt(fixture, { ios: '101' }),
      // A receipt from another commit or branch proves nothing about this promotion.
      (fixture: ReturnType<typeof stageFixture>): void =>
        writeRolloutReceipt(fixture, { ios: '555' }, { commitHash: 'c'.repeat(40) }),
      (fixture: ReturnType<typeof stageFixture>): void =>
        writeRolloutReceipt(fixture, { ios: '555' }, { branch: 'pr-beta' }),
    ]) {
      const fixture = stageFixture();
      leaveReceipt(fixture);
      const server = branchServer(fixture, 'production');
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, server.fetchImpl),
          rollout: {
            percentage: 5,
            receiptPath: rolloutReceiptPath(fixture),
            connect: async () => rolloutReader(sameCommit).reader,
          },
        }),
      ).rejects.toThrow('ios production has an active rollout of another update (555); promotion was refused.');
      expect(server.calls).toEqual([]);
    }
  });

  it('does not accept a recorded id whose live update was built from another commit', async () => {
    const fixture = stageFixture();
    writeRolloutReceipt(fixture, { ios: '101' });
    const server = branchServer(fixture, 'production');
    const admin = rolloutReader({ ios: { updateId: 101, commitHash: 'c'.repeat(40), percentage: 5 } });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      }),
    ).rejects.toThrow('active rollout of another update (101)');
  });

  it('refuses when the live rollout belongs to another update', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    const admin = rolloutReader({ ios: { updateId: 900, commitHash: 'c'.repeat(40), percentage: 25 } });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      }),
    ).rejects.toThrow('ios production has an active rollout of another update (900); promotion was refused.');
    expect(server.calls).toEqual([]);
  });

  it('refuses a 409 on the lease request even when the winning rollout is the same commit', async () => {
    const fixture = stageFixture();
    const admin = rolloutReader({});
    const server = branchServer(fixture, 'production', {
      requestStatus: { ios: 409 },
      // Another run of this same commit won the race for iOS. This run was never
      // leased that update, so it cannot vouch for what is in it.
      onRequest: (platform) => {
        if (platform === 'ios') {
          admin.live.ios = { updateId: 555, commitHash: COMMIT, percentage: 5 };
        }
      },
    });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      }),
    ).rejects.toThrow('ios production has an active rollout of another update (555); promotion was refused.');
    expect(server.calls.some((call) => call.init.method === 'PUT')).toBe(false);
  });

  it('counts a 409 on finalize as success only when the rollout carries its lease id', async () => {
    const fixture = stageFixture();
    const mine = rolloutReader({});
    const retried = branchServer(fixture, 'production', {
      finalizeStatus: { ios: 409, android: 409 },
      onFinalize: (platform) => {
        mine.live[platform] = { updateId: LEASE_IDS[platform], commitHash: COMMIT, percentage: 5 };
      },
    });
    await promoteArchivedOta({
      ...promoteOptions(fixture, retried.fetchImpl),
      rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => mine.reader },
    });

    const theirs = rolloutReader({});
    const raced = branchServer(fixture, 'production', {
      finalizeStatus: { ios: 409 },
      onFinalize: () => {
        theirs.live.ios = { updateId: 900, commitHash: COMMIT, percentage: 5 };
      },
    });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, raced.fetchImpl),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => theirs.reader },
      }),
    ).rejects.toThrow('active rollout of another update (900)');
  });

  it('still fails closed on a 409 when no rollout is its own', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production', { requestStatus: { ios: 409 } });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: {
          percentage: 5,
          receiptPath: rolloutReceiptPath(fixture),
          connect: async () => rolloutReader({}).reader,
        },
      }),
    ).rejects.toThrow('ios production has an active rollout; promotion was refused.');
  });

  it('records exact unchanged heads without uploading or finalizing when both lease requests return406', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production', { requestStatus: { ios: 406, android: 406 } });
    await promoteArchivedOta({
      ...promoteOptions(fixture, server.fetchImpl),
      rollout: {
        percentage: 5,
        receiptPath: rolloutReceiptPath(fixture),
        connect: async () => rolloutReader({}).reader,
      },
    });
    expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toMatchObject({
      updateIds: {},
      unchangedPlatforms: BASELINE_IDS,
    });
    expect(
      server.calls.some((call) => call.init.method === 'PUT' || call.url.pathname.includes('/markUpdateAsUploaded/')),
    ).toBe(false);
  });

  it.each(['ios', 'android'] as const)(
    'persists %s unchanged before the other platform uploads, then resumes without publishing it',
    async (unchanged) => {
      const fixture = stageFixture();
      const changed = unchanged === 'ios' ? 'android' : 'ios';
      const admin = rolloutReader({});
      const server = branchServer(fixture, 'production', {
        requestStatus: { [unchanged]: 406 },
        onFinalize: (platform) => {
          expect(platform).toBe(changed);
          expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toMatchObject({
            unchangedPlatforms: { [unchanged]: BASELINE_IDS[unchanged] },
          });
          admin.live[platform] = { updateId: LEASE_IDS[platform], commitHash: COMMIT, percentage: 5 };
        },
      });
      const checkedFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        if (init.method === 'PUT') {
          expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toMatchObject({
            unchangedPlatforms: { [unchanged]: BASELINE_IDS[unchanged] },
          });
        }
        return server.fetchImpl(input, init);
      }) as unknown as typeof fetch;
      const options = {
        ...promoteOptions(fixture, checkedFetch),
        rollout: { percentage: 5, receiptPath: rolloutReceiptPath(fixture), connect: async () => admin.reader },
      };
      await promoteArchivedOta(options);
      expect(
        server.calls
          .filter((call) => call.url.pathname.includes('/markUpdateAsUploaded/'))
          .map((call) => call.url.searchParams.get('platform')),
      ).toEqual([changed]);
      const callsBeforeResume = server.calls.length;
      await promoteArchivedOta(options);
      expect(server.calls.slice(callsBeforeResume).every((call) => call.url.pathname === '/manifest')).toBe(true);
      expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8')).updateIds).toEqual({
        [changed]: String(LEASE_IDS[changed]),
      });
    },
  );

  it('stops before all uploads when durable checkpoint recording throws', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production', { requestStatus: { ios: 406 } });
    const onRecord = vi.fn(() => {
      throw new Error('Checkpoint write failed');
    });
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: {
          percentage: 5,
          receiptPath: rolloutReceiptPath(fixture),
          connect: async () => rolloutReader({}).reader,
          onRecord,
        },
      }),
    ).rejects.toThrow('Checkpoint write failed');
    expect(onRecord).toHaveBeenCalledWith(
      expect.objectContaining({ unchangedPlatforms: { ios: BASELINE_IDS.ios }, updateIds: {} }),
    );
    expect(
      server.calls.some((call) => call.init.method === 'PUT' || call.url.pathname.includes('/markUpdateAsUploaded/')),
    ).toBe(false);
  });

  it.each(['bundle', 'assets', 'config', 'uuid'] as const)(
    'refuses a false406 with mismatched %s before any bytes upload',
    async (mismatch) => {
      const fixture = stageFixture();
      const server = branchServer(fixture, 'production', { requestStatus: { android: 406 } });
      let requestSeen = false;
      const wrongFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const response = await server.fetchImpl(input, init);
        const url = requestUrl(input);
        if (url.pathname.includes('/requestUploadUrl/') && url.searchParams.get('platform') === 'android') {
          requestSeen = true;
        }
        if (
          url.pathname !== '/manifest' ||
          !requestSeen ||
          new Headers(init.headers).get('expo-platform') !== 'android'
        ) {
          return response;
        }
        const manifest = (await response.json()) as {
          id: string;
          launchAsset: { hash: string };
          assets: { hash: string }[];
          extra: { expoClient: unknown };
        };
        if (mismatch === 'bundle') {
          manifest.launchAsset.hash = 'wrong';
        }
        if (mismatch === 'assets') {
          manifest.assets = [];
        }
        if (mismatch === 'config') {
          manifest.extra.expoClient = {};
        }
        if (mismatch === 'uuid') {
          manifest.id = BASELINE_IDS.ios;
        }
        return Response.json(manifest);
      }) as unknown as typeof fetch;
      await expect(
        promoteArchivedOta({
          ...promoteOptions(fixture, wrongFetch),
          rollout: {
            percentage: 5,
            receiptPath: rolloutReceiptPath(fixture),
            connect: async () => rolloutReader({}).reader,
          },
        }),
      ).rejects.toThrow(/differs|hashes differ/);
      expect(
        server.calls.some((call) => call.init.method === 'PUT' || call.url.pathname.includes('/markUpdateAsUploaded/')),
      ).toBe(false);
      expect(JSON.parse(readFileSync(rolloutReceiptPath(fixture), 'utf8'))).toMatchObject({
        updateIds: { ios: '101' },
        unchangedPlatforms: {},
      });
    },
  );

  it('refuses unchanged recovery after an external UUID change even when bytes still match', async () => {
    const fixture = stageFixture();
    writeRolloutReceipt(fixture, {}, {});
    const path = rolloutReceiptPath(fixture);
    const record = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    record.unchangedPlatforms = { ios: BASELINE_IDS.ios };
    writeFileSync(path, JSON.stringify(record));
    const server = branchServer(fixture, 'production');
    const wrongFetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const response = await server.fetchImpl(input, init);
      if (requestUrl(input).pathname !== '/manifest') {
        return response;
      }
      return Response.json({ ...((await response.json()) as Record<string, unknown>), id: BASELINE_IDS.android });
    }) as unknown as typeof fetch;
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, wrongFetch),
        rollout: { percentage: 5, receiptPath: path, connect: async () => rolloutReader({}).reader },
      }),
    ).rejects.toThrow('unchanged baseline UUID differs');
    expect(server.calls.every((call) => call.url.pathname === '/manifest')).toBe(true);
  });

  it('fails when the rollout never shows up after finalize', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: {
          percentage: 5,
          receiptPath: rolloutReceiptPath(fixture),
          connect: async () => rolloutReader({}).reader,
        },
      }),
    ).rejects.toThrow('ios production shows no rollout for update 101 after promotion.');
  });

  it('rejects a percentage outside 1 to 99', async () => {
    const fixture = stageFixture();
    const server = branchServer(fixture, 'production');
    await expect(
      promoteArchivedOta({
        ...promoteOptions(fixture, server.fetchImpl),
        rollout: {
          percentage: 100,
          receiptPath: rolloutReceiptPath(fixture),
          connect: async () => rolloutReader({}).reader,
        },
      }),
    ).rejects.toThrow('whole number from 1 to 99');
  });
});
