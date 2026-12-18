import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, vi } from 'vitest';
import { hashSourceMapExport } from '../../mobile-upload-sourcemaps';
import { parseStageReceipt } from '../../mobile-ota-promote';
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
        ios: { runtimeVersion: RUNTIME, bundleSha256: hashes.ios, fileHashes: hashSourceMapExport(join(root, 'ios')) },
        android: {
          runtimeVersion: RUNTIME,
          bundleSha256: hashes.android,
          fileHashes: hashSourceMapExport(join(root, 'android')),
        },
      },
      baselineProductionUpdateIds: BASELINE_IDS,
    }),
  );
  return { root, receiptPath, hashes, iosExport: join(root, 'ios'), androidExport: join(root, 'android') };
}

function refreshStageFileHashes(fixture: ReturnType<typeof stageFixture>): void {
  const receipt = parseStageReceipt(JSON.parse(readFileSync(fixture.receiptPath, 'utf8')) as unknown);
  for (const platform of ['ios', 'android'] as const) {
    receipt.platforms[platform].fileHashes = hashSourceMapExport(join(fixture.root, platform));
  }
  writeFileSync(fixture.receiptPath, JSON.stringify(receipt));
}

/** Put a Hermes map next to each staged bundle, where `expo export --dump-sourcemap` leaves it. */
function writeSourcemaps(fixture: ReturnType<typeof stageFixture>) {
  const write = (platform: 'ios' | 'android') => {
    const path = `_expo/static/js/${platform}/main.hbc.map`;
    const bytes = Buffer.from(JSON.stringify({ version: 3, sources: [`${platform}.tsx`], mappings: 'AAAA' }));
    writeFileSync(join(fixture.root, platform, path), bytes);
    return { path, bytes };
  };
  const maps = { ios: write('ios'), android: write('android') };
  refreshStageFileHashes(fixture);
  return maps;
}

export {
  APP_ID,
  COMMIT,
  EXPORT_ASSET_HASH,
  RUNTIME,
  BASELINE_IDS,
  requestUrl,
  stageFixture,
  refreshStageFileHashes,
  writeSourcemaps,
};
