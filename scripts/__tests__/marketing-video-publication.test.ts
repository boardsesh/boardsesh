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
import { archiveHintKey } from '../lib/marketing-video/capture-plan';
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
  planReview,
  preview,
  promote,
  readReview,
  reviewKey,
  reviewedPost,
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
      throw Object.assign(new Error('Missing object'), { name: 'NoSuchKey', $metadata: { httpStatusCode: 404 } });
    }
    return {
      ETag: '"saved"',
      ContentLength: stored.length,
      Body: {
        transformToString: () => stored.toString(),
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
  vi.stubEnv('INSTAGRAM_USER_ID', '1781');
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
  vi.unstubAllEnvs();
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
    const identity = await planReview(client, project, head);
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
    const url = await promote(client, receipt, 0);
    expect(url).toBe(approvedOrigin + '/' + permanentKey(cut));
    expect(objects.get(buckets.approved + '/' + permanentKey(cut))).toEqual(bytes);
    expect(objects.get(buckets.approved + '/' + archiveHintKey(cut))?.toString()).toBe(sha256(bytes));
    objects.delete(buckets.previews + '/' + cut.key);
    expect(await promote(client, receipt, 0)).toBe(url);
    expect(await archivedVideo(client, captionEdit)).toEqual(bytes);
    objects.delete(buckets.approved + '/' + permanentKey(cut));
    expect(await archivedVideo(client, captionEdit)).toBeUndefined();
    expect(reviewStatus(receipt)).not.toBe(reviewStatus({ ...receipt, cuts: [] }));
    const refreshed = { ...cut, key: 'previews/101/999/' + cut.sha256 + '.mp4', created: 999 };
    expect(reviewStatus(receipt)).toBe(reviewStatus({ ...receipt, cuts: [refreshed] }));
    expect(reviewStatus(receipt)).not.toBe(reviewStatus({ ...receipt, cuts: [{ ...cut, sha256: sha256('other') }] }));
  });

  it('binds the Instagram account and never upgrades an archive-only review into a post', async () => {
    const project = { ...starter(), instagram: { postId: 'recap', caption: 'A year on the board', shareToFeed: true } };
    const pending = await planReview(client, project, head);
    const ready = await preview(client, pr, pending, bytes);
    expect(reviewedPost(project, ready)).toEqual(project.instagram);
    const postKey = buckets.state + '/instagram/1781/posts/recap.json';
    objects.set(
      postKey,
      Buffer.from(JSON.stringify({ status: 'published', containerId: '100', sha256: sha256(bytes) })),
    );
    const frozen = await preview(client, pr, await planReview(client, project, head), bytes);
    objects.delete(postKey);
    const receipt = { pr, head, cuts: [frozen] };
    expect(reviewStatus(receipt)).not.toBe(reviewStatus({ ...receipt, cuts: [ready] }));
    expect(reviewedPost(project, frozen)).toBeUndefined();
    const renewed = await preview(client, pr, frozen, bytes);
    expect(reviewedPost(project, renewed)).toBeUndefined();
    vi.stubEnv('INSTAGRAM_USER_ID', '1782');
    for (const entry of [ready, renewed]) {
      expect(() => verifyReview({ ...receipt, cuts: [entry] }, pr, head, [identify(project, head)])).toThrow(
        'Merged inputs',
      );
    }
  });

  it('requires a fresh preview per review even when another release archived identical bytes', async () => {
    const project = starter();
    const first = await preview(client, pr, await planReview(client, project, head), bytes);
    const original = { pr, head, cuts: [first] };
    const url = await promote(client, original, 0);
    const configured = { ...project, instagram: { postId: 'new-post', caption: 'Reviewed', shareToFeed: false } };
    const second = await preview(client, pr + 1, await planReview(client, configured, head), bytes);
    const another = { pr: pr + 1, head, cuts: [second] };
    const expired = { ...second, created: Date.now() - 31 * 86400_000 };
    await expect(promote(client, { ...another, cuts: [expired] }, 0)).rejects.toThrow('expired');
    objects.delete(buckets.previews + '/' + second.key);
    await expect(promote(client, another, 0)).rejects.toMatchObject({ name: 'NoSuchKey' });
    objects.set(buckets.previews + '/' + second.key, bytes);
    expect(await promote(client, another, 0)).toBe(url);
    objects.delete(buckets.previews + '/' + second.key);
    expect(await promote(client, { ...another, cuts: [expired] }, 0)).toBe(url);
    await expect(promote(client, { ...another, head: 'a'.repeat(40), cuts: [expired] }, 0)).rejects.toThrow('expired');
    await expect(
      promote(client, { ...another, cuts: [{ ...expired, instructions: sha256('edited') }] }, 0),
    ).rejects.toThrow('expired');
  });

  it('rejects stale previews, wrong bytes and collisions on the archive key', async () => {
    const cut = await preview(client, pr, await planReview(client, starter(), head), bytes);
    const receipt = { pr, head, cuts: [cut] };
    expect(needsRenewal({ pr, head, cuts: [cut] })).toBe(false);
    const old = { ...cut, created: Date.now() - 31 * 86400_000 };
    expect(needsRenewal({ pr, head, cuts: [old] })).toBe(true);
    await expect(promote(client, { ...receipt, cuts: [old] }, 0)).rejects.toThrow('expired');
    objects.set(buckets.previews + '/' + cut.key, Buffer.from('stale'));
    await expect(promote(client, receipt, 0)).rejects.toThrow('checksum');
    objects.set(buckets.previews + '/' + cut.key, bytes);
    objects.set(buckets.approved + '/' + permanentKey(cut), Buffer.from('wrong'));
    await expect(promote(client, receipt, 0)).rejects.toThrow('checksum');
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
