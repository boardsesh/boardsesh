import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { validateAssets, type Project } from './project';

export const buckets = {
  assets: 'boardsesh-video-assets',
  previews: 'boardsesh-video-previews',
  approved: 'boardsesh-videos',
  state: 'boardsesh-video-state',
};
export const previewOrigin = 'https://video-previews.boardsesh.com';
export const approvedOrigin = 'https://videos.boardsesh.com';

export function createVideoClient(environment = process.env): S3Client {
  const endpoint = environment.VIDEO_R2_ENDPOINT;
  const accessKeyId = environment.VIDEO_R2_ACCESS_KEY_ID;
  const secretAccessKey = environment.VIDEO_R2_SECRET_ACCESS_KEY;
  if (
    !endpoint ||
    !/^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com\/?$/.test(endpoint) ||
    !accessKeyId ||
    !secretAccessKey
  ) {
    throw new Error(
      'Configure VIDEO_R2_ENDPOINT, VIDEO_R2_ACCESS_KEY_ID and VIDEO_R2_SECRET_ACCESS_KEY. See docs/marketing/video-workflow.md.',
    );
  }
  return new S3Client({
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    region: 'auto',
    maxAttempts: 4,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

export const sha256 = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function fileDigest(path: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

export async function readObject(client: S3Client, bucket: string, key: string, limit = 1024 * 1024) {
  const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!result.Body || !result.ContentLength || result.ContentLength > limit) {
    throw new Error(`Unexpected object size for ${key}`);
  }
  return Buffer.from(await result.Body.transformToByteArray());
}

export function hasStatus(error: unknown, code: number) {
  return (error as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode === code;
}

// A key is immutable. On contention the caller still verifies the winning bytes.
export async function putOnce(
  client: S3Client,
  bucket: string,
  key: string,
  body: Buffer | ReturnType<typeof createReadStream>,
  contentType: string,
  cacheControl = 'private, no-store',
) {
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        IfNoneMatch: '*',
        CacheControl: cacheControl,
      }),
    );
  } catch (error) {
    if (!hasStatus(error, 412)) {
      throw error;
    }
  }
}

export async function importAsset(client: S3Client, path: string, assetDir: string, alias = basename(path)) {
  const size = statSync(path).size;
  if (!size || size > 2 * 1024 ** 3) {
    throw new Error('Use a non-empty source file up to 2 GiB.');
  }
  const digest = await fileDigest(path);
  const ext = extname(path).slice(1).toLowerCase();
  const entry = validateAssets({ [alias]: { sha256: digest, ext } });
  const key = 'sources/' + digest + '.' + ext;
  const source = createReadStream(path);
  try {
    await putOnce(client, buckets.assets, key, source, 'application/octet-stream');
  } finally {
    source.destroy();
  }
  // Check the winning object, including when a concurrent import won.
  // Keep the verified download for the next offline preview.
  await hydrateAssets({ assets: entry }, assetDir, () => client, true);
  return entry;
}

export async function hydrateAssets(
  project: Pick<Project, 'assets'>,
  assetDir: string,
  getClient: () => S3Client,
  verifyRemote = false,
) {
  for (const { sha256: expected, ext } of Object.values(project.assets)) {
    const name = `${expected}.${ext}`;
    const path = join(assetDir, name);
    if (!verifyRemote && existsSync(path) && (await fileDigest(path)) === expected) {
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    const tempFile = path + '.' + process.pid + '.part';
    const { Body, ContentLength } = await getClient().send(
      new GetObjectCommand({ Bucket: buckets.assets, Key: 'sources/' + name }),
    );
    if (!Body || !ContentLength || ContentLength > 2 * 1024 ** 3) {
      throw new Error(`Invalid size for ${name}`);
    }
    try {
      await pipeline(Body.transformToWebStream(), createWriteStream(tempFile, { flags: 'wx', mode: 0o600 }));
      if ((await fileDigest(tempFile)) !== expected) {
        throw new Error(`Wrong checksum for ${name}`);
      }
      renameSync(tempFile, path);
    } finally {
      if (existsSync(tempFile)) {
        unlinkSync(tempFile);
      }
    }
  }
}
