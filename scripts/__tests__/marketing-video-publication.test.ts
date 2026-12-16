import { ReadStream, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buffer } from 'node:stream/consumers';
import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { desiredR2Buckets } from '../../infra/cloudflare/config';
import { createProject } from '../lib/marketing-video/scaffold';
import { loadProject } from '../lib/marketing-video/project';
import { changedIds } from '../lib/marketing-video/inputs';
import {
  approvedOrigin,
  buckets,
  createVideoClient,
  hydrateAssets,
  importAsset,
  previewOrigin,
  sha256,
} from '../lib/marketing-video/storage';
import {
  archivedVideo,
  identify,
  needsRenewal,
  permanentKey,
  preview,
  promote,
  readReview,
  reviewKey,
  reviewStatus,
  saveReview,
  verifyReview,
} from '../lib/marketing-video/publication';

const bytes = Buffer.from('0000ftypisom0000000000000000000000000000000000000000');
const head = 'f'.repeat(40);
const pr = 101;
const objects = new Map<string, Buffer>();
const client = {
  async send(command: GetObjectCommand | PutObjectCommand) {
    const path = command.input.Bucket + '/' + command.input.Key;
    const stored = objects.get(path);
    if (command instanceof PutObjectCommand) {
      if (command.input.IfNoneMatch === '*' && stored) {
        throw { $metadata: { httpStatusCode: 412 } };
      }
      const body = command.input.Body;
      const content = body instanceof ReadStream ? await buffer(body) : Buffer.from(body as Buffer);
      objects.set(path, content);
      return {};
    }
    if (!stored) {
      throw { $metadata: { httpStatusCode: 404 } };
    }
    return {
      ContentLength: stored.length,
      Body: {
        transformToByteArray: () => stored,
        transformToWebStream: () => new Response(new Uint8Array(stored)).body,
      },
    };
  },
} as unknown as S3Client;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marketing-video-test-'));
  objects.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, options: RequestInit) => {
      const key = url.replace(previewOrigin, buckets.previews).replace(approvedOrigin, buckets.approved);
      const body = objects.get(key)!;
      if (!body) {
        return new Response(null, { status: 404 });
      }
      if (!options.headers) {
        return new Response(new Uint8Array(body));
      }
      expect(options.headers).toEqual({ Range: 'bytes=0-31' });
      return new Response(new Uint8Array(body.subarray(0, 32)), {
        status: 206,
        headers: { 'Content-Range': `bytes 0-31/${body.length}`, 'Content-Type': 'video/mp4' },
      });
    }),
  );
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

function starter() {
  createProject(join(root, 'recap'), 'recap');
  return loadProject(join(root, 'recap'));
}

describe('marketing video publication', () => {
  it('keeps both sources and publishing state private and expires only previews', () => {
    const configs = Object.fromEntries(desiredR2Buckets.map((bucket) => [bucket.name, bucket]));
    for (const name of [buckets.assets, buckets.state]) {
      expect(configs[name]).toMatchObject({ customDomain: null, r2DevDomainEnabled: false });
    }
    expect(configs[buckets.approved].customDomain).toBe(new URL(approvedOrigin).hostname);
    expect(configs[buckets.approved].lifecycleRule).toBeUndefined();
    expect(configs[buckets.previews].customDomain).toBe(new URL(previewOrigin).hostname);
    expect(configs[buckets.previews].lifecycleRule).toMatchObject({
      enabled: true,
      conditions: { prefix: 'previews/' },
      deleteObjectsTransition: { condition: { maxAge: 2592000 } },
    });
    expect(() => createVideoClient({ VIDEO_R2_ENDPOINT: 'http://example.com' })).toThrow('VIDEO_R2_ENDPOINT');
  });

  it('imports by checksum, verifies the remote object, and previews offline from the local copy', async () => {
    const path = join(root, 'clip.mov');
    writeFileSync(path, bytes);
    const assets = await importAsset(client, path, join(root, 'cache'));
    const name = sha256(bytes) + '.mov';
    expect(assets['clip.mov'].sha256).toBe(sha256(bytes));
    expect(readFileSync(join(root, 'cache', name))).toEqual(bytes);
    await hydrateAssets({ assets }, join(root, 'cache'), () => {
      throw new Error('unexpected download');
    });
    objects.set(buckets.assets + '/sources/' + name, Buffer.from('stale'));
    await expect(importAsset(client, path, join(root, 'cache'))).rejects.toThrow('checksum');
    expect(readFileSync(join(root, 'cache', name))).toEqual(bytes);
  });

  it('binds the PR, commit, cut and caption, and promotes exactly the previewed bytes once', async () => {
    const project = starter();
    const identity = identify(project, head);
    const cut = await preview(client, pr, identity, bytes);
    const receipt = { pr, head, cuts: [cut] };
    await saveReview(client, receipt);
    expect(await readReview(client, reviewKey(pr, head))).toEqual(receipt);
    expect(await readReview(client, reviewKey(pr, 'latest'))).toEqual(receipt);
    expect(await readReview(client, reviewKey(pr, 'unknown'))).toBeUndefined();
    verifyReview(receipt, pr, head, [identity]);
    expect(() => verifyReview(receipt, pr + 1, head, [identity])).toThrow();
    expect(() => verifyReview(receipt, pr, '1'.repeat(40), [identity])).toThrow();
    expect(() => verifyReview(receipt, pr, head, [])).toThrow();
    const changed = { ...project, instagram: { postId: 'recap', shareToFeed: true, caption: 'New copy' } };
    const captionEdit = identify(changed, head);
    expect(captionEdit.inputs).toBe(identity.inputs);
    expect(() => verifyReview(receipt, pr, head, [captionEdit])).toThrow();
    writeFileSync(join(project.dir, 'scenes/outro.js'), 'window.drawFrame = () => {};');
    expect(() => verifyReview(receipt, pr, head, [identify(project, head)])).toThrow();
    const url = await promote(client, cut);
    expect(url).toBe(approvedOrigin + '/' + permanentKey(cut));
    expect(objects.get(buckets.approved + '/' + permanentKey(cut))).toEqual(bytes);
    objects.delete(buckets.previews + '/' + cut.key);
    expect(await promote(client, cut)).toBe(url);
    expect(await archivedVideo(client, captionEdit)).toEqual(bytes);
    expect(reviewStatus(receipt)).not.toBe(reviewStatus({ ...receipt, cuts: [] }));
    const refreshed = { ...cut, key: 'previews/101/999/' + cut.sha256 + '.mp4', created: 999 };
    expect(reviewStatus(receipt)).toBe(reviewStatus({ ...receipt, cuts: [refreshed] }));
    expect(reviewStatus(receipt)).not.toBe(reviewStatus({ ...receipt, cuts: [{ ...cut, sha256: sha256('other') }] }));
  });

  it('rejects stale previews, wrong bytes and collisions on the archive key', async () => {
    const cut = await preview(client, pr, identify(starter(), head), bytes);
    expect(needsRenewal({ pr, head, cuts: [cut] })).toBe(false);
    const old = { ...cut, created: Date.now() - 31 * 86400_000 };
    expect(needsRenewal({ pr, head, cuts: [old] })).toBe(true);
    await expect(promote(client, old)).rejects.toThrow('expired');
    objects.set(buckets.previews + '/' + cut.key, Buffer.from('stale'));
    await expect(promote(client, cut)).rejects.toThrow('checksum');
    objects.set(buckets.approved + '/' + permanentKey(cut), Buffer.from('wrong'));
    await expect(promote(client, cut)).rejects.toThrow('checksum');
  });

  it('selects every changed project once and ignores unrelated files', () => {
    expect(
      changedIds([
        'README.md',
        'marketing/videos/spot/video.toml',
        'marketing/videos/recap/assets.json',
        'marketing/videos/spot/scene.js',
      ]),
    ).toEqual(['recap', 'spot']);
    expect(() => changedIds(['marketing/videos/../unsafe'])).toThrow();
  });
});
