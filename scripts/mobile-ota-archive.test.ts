import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { COMMIT, RUNTIME, requestUrl, stageFixture, writeSourcemaps } from './__tests__/helpers/ota-archive-fixtures';
import { publishArchivedOta, retainOtaExport } from './lib/ota-archive';
import { assertSourceMapExportHashes, hashSourceMapExport, verifySourceMapReceipt } from './mobile-upload-sourcemaps';
import { buildEasUpdateArgs } from './mobile-publish';

describe('retained platform exports', () => {
  it('replaces stale files and receipts on a second publish without touching the other platform', () => {
    const { root: mobileDir, iosExport, androidExport } = stageFixture();
    const retain = (platform: 'ios' | 'android', outputDir: string, revision: number) =>
      retainOtaExport({
        mobileDir,
        outputDir,
        platform,
        receipt: { revision, fileHashes: hashSourceMapExport(outputDir) },
      });
    const android = retain('android', androidExport, 1);
    const androidHashes = hashSourceMapExport(android.exportDir);
    const obsolete = join(iosExport, 'old.hbc.map');
    writeFileSync(obsolete, 'stale map');
    const previous = retain('ios', iosExport, 1);
    expect(existsSync(join(previous.exportDir, 'old.hbc.map'))).toBe(true);
    rmSync(obsolete);
    writeFileSync(join(iosExport, 'new.hbc.map'), 'current map');
    const current = retain('ios', iosExport, 2);
    const receipt = JSON.parse(readFileSync(current.receiptPath, 'utf8'));
    expect(receipt.revision).toBe(2);
    expect(existsSync(join(current.exportDir, 'old.hbc.map'))).toBe(false);
    expect(hashSourceMapExport(current.exportDir)).toEqual(hashSourceMapExport(iosExport));
    expect(() => assertSourceMapExportHashes(current.exportDir, receipt.fileHashes)).not.toThrow();
    expect(hashSourceMapExport(android.exportDir)).toEqual(androidHashes);
  });

  it('keeps the previous receipt and archive when a replacement fails validation', () => {
    const { root: mobileDir, iosExport: outputDir } = stageFixture();
    const receipt = { fileHashes: hashSourceMapExport(outputDir) };
    const options = { mobileDir, outputDir, platform: 'ios' as const, receipt };
    const original = retainOtaExport(options);
    writeFileSync(join(outputDir, 'extra.map'), 'unexpected');
    expect(() => retainOtaExport(options)).toThrow('files differ');
    expect(hashSourceMapExport(original.exportDir)).toEqual(receipt.fileHashes);
    expect(JSON.parse(readFileSync(original.receiptPath, 'utf8'))).toEqual(receipt);
  });
});

describe('offline publication verification', () => {
  it('requires acceptance for this branch, platform and commit and checks both copies of the export', () => {
    const { root: mobileDir, iosExport: outputDir } = stageFixture();
    const dist = join(mobileDir, 'dist');
    cpSync(outputDir, dist, { recursive: true });
    const receipt = {
      platform: 'ios',
      branch: 'production',
      commitHash: COMMIT,
      mapsAccepted: true,
      fileHashes: hashSourceMapExport(outputDir),
    };
    const { receiptPath, exportDir } = retainOtaExport({ mobileDir, outputDir, platform: 'ios', receipt });
    const verify = () => verifySourceMapReceipt(mobileDir, 'ios', 'production', COMMIT);
    expect(verify).not.toThrow();
    for (const mismatch of [{ branch: 'pr-staging' }, { platform: 'android' }, { commitHash: 'different' }]) {
      writeFileSync(receiptPath, JSON.stringify({ ...receipt, ...mismatch }));
      expect(verify).toThrow('different publication');
    }
    writeFileSync(receiptPath, JSON.stringify({ ...receipt, mapsAccepted: false }));
    expect(verify).toThrow('Sentry acceptance');
    writeFileSync(receiptPath, JSON.stringify(receipt));
    writeFileSync(join(dist, 'stale.map'), 'unexpected');
    expect(verify).toThrow('files differ');
    rmSync(join(dist, 'stale.map'));
    writeFileSync(join(exportDir, 'stale.map'), 'unexpected');
    expect(verify).toThrow('files differ');
  });
});

describe('prevalidated EAS exports', () => {
  it('requires EAS to publish an already validated export', () => {
    const args = buildEasUpdateArgs('fix-branch', 'preview message', 'all');

    expect(args).toEqual([
      'eas-cli@16',
      'update',
      '--branch',
      'fix-branch',
      '--message',
      'preview message',
      '--platform',
      'all',
      '--non-interactive',
      '--skip-bundler',
      '--input-dir',
      'dist',
    ]);
    // `eas update` has no --upload-rate; passing one would abort the EAS path.
    expect(args).not.toContain('--upload-rate');
  });
});

describe('archived OTA publication', () => {
  it.each([false, true])('publishes exact archived bytes with source map present=%s', async (hasSourceMap) => {
    const fixture = stageFixture();
    const maps = hasSourceMap ? writeSourcemaps(fixture) : null;
    const received: Array<{ url: URL; init: RequestInit }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = requestUrl(input);
      received.push({ url, init });
      if (url.pathname.endsWith('/requestUploadUrl/pr-5885')) {
        return Response.json({
          updateId: 101,
          uploadRequests: [
            {
              requestUploadUrl: 'https://bucket.example/bundle',
              fileName: 'main.hbc',
              filePath: '_expo/static/js/ios/main.hbc',
            },
            ...(maps
              ? [
                  {
                    requestUploadUrl: 'https://bucket.example/map',
                    fileName: 'main.hbc.map',
                    filePath: maps.ios.path,
                    originalFileName: maps.ios.path,
                    hash: createHash('sha256').update(maps.ios.bytes).digest('base64url'),
                  },
                ]
              : []),
          ],
        });
      }
      return new Response('', { status: 200 });
    });
    await expect(
      publishArchivedOta({
        exportDir: fixture.iosExport,
        platform: 'ios',
        bundleSha256: fixture.hashes.ios,
        runtimeVersion: RUNTIME,
        branch: 'pr-5885',
        commitHash: COMMIT,
        message: 'test',
        manifestUrl: 'https://updates.example/manifest',
        token: 'secret',
        fetchImpl,
      }),
    ).resolves.toBe('published');
    expect(received[0].url.pathname).toContain('/requestUploadUrl/pr-5885');
    const leaseBody = JSON.parse(received[0].init.body as string) as { sourcemap?: unknown; files: { path: string }[] };
    if (maps) {
      expect(leaseBody.sourcemap).toEqual({
        path: maps.ios.path,
        hash: createHash('sha256').update(maps.ios.bytes).digest('base64url'),
      });
      expect(leaseBody.files.map((file) => file.path)).not.toContain(maps.ios.path);
      const mapUpload = received.find((call) => call.url.pathname === '/map');
      expect(Buffer.from(mapUpload?.init.body as Buffer)).toEqual(maps.ios.bytes);
    } else {
      expect(leaseBody).not.toHaveProperty('sourcemap');
    }

    expect(received.at(-1)?.url.pathname).toContain('/markUpdateAsUploaded/pr-5885');
    const upload = received.find((call) => call.init.method === 'PUT');
    expect(Buffer.from(upload?.init.body as Buffer)).toEqual(
      readFileSync(join(fixture.iosExport, '_expo/static/js/ios/main.hbc')),
    );
    expect(new Headers(upload?.init.headers).has('Authorization')).toBe(false);
  });
  it('refuses a changed bundle before contacting any server', async () => {
    const fixture = stageFixture();
    const fetchImpl = vi.fn();
    writeFileSync(join(fixture.iosExport, '_expo/static/js/ios/main.hbc'), 'changed');
    await expect(
      publishArchivedOta({
        exportDir: fixture.iosExport,
        platform: 'ios',
        bundleSha256: fixture.hashes.ios,
        runtimeVersion: RUNTIME,
        branch: 'pr-staging',
        commitHash: COMMIT,
        message: '',
        manifestUrl: 'https://updates.example/manifest',
        token: 'secret',
        fetchImpl,
      }),
    ).rejects.toThrow('SHA-256');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
