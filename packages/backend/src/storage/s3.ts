import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  type ObjectCannedACL,
  type PutObjectCommandInput,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'stream';
import { logger } from '../utils/logger';
import { ALLOWED_IMAGE_SIZES, resizedVariantKey } from '../lib/image-resize';
import {
  BUCKET_ENV_PREFIX,
  describeBucketConfig,
  isBucketConfigured,
  readBucketConfig,
  type BucketConfig,
  type StorageBucket,
} from './bucket-config';

export type { StorageBucket };

// One client and one resolved config per named bucket. Resolution is lazy and
// cached: the config is read from the environment the first time a bucket is
// touched, which is what lets a process that never uploads an avatar run with
// no MEDIA_* variables set at all.
const clients = new Map<StorageBucket, S3Client>();
const streamClients = new Map<StorageBucket, S3Client>();
const configs = new Map<StorageBucket, BucketConfig>();

/**
 * Clear the cached clients and configs.
 *
 * Primarily a test seam — the config is read once per process, so a test that
 * mutates `process.env` needs this to be observed. Also lets an operator apply
 * a corrected variable by restarting the module rather than the process.
 */
export function resetStorageClients(): void {
  clients.clear();
  streamClients.clear();
  configs.clear();
}

/**
 * Check whether a bucket is configured. Defaults to `media` so the many call
 * sites that only ever meant "is object storage on?" keep reading naturally.
 */
export function isS3Configured(bucket: StorageBucket = 'media'): boolean {
  return isBucketConfigured(bucket);
}

function getConfig(bucket: StorageBucket): BucketConfig {
  const cached = configs.get(bucket);
  if (cached) return cached;

  const config = readBucketConfig(bucket);
  if (!config) {
    throw new Error(
      `Storage bucket '${bucket}' is not configured. Set ${bucket.toUpperCase()}_S3_BUCKET_NAME with its ` +
        `matching credentials, or the legacy AWS_S3_BUCKET_NAME / AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.`,
    );
  }

  configs.set(bucket, config);
  // Logged once per bucket per process. This line is the cheapest guard there
  // is against a typo'd bucket name or a stray public-read ACL: both are
  // otherwise invisible until they 403 or 501 a user's upload.
  logger.info(describeBucketConfig(bucket, config));
  return config;
}

function getS3Client(bucket: StorageBucket, streaming = false): S3Client {
  const clientCache = streaming ? streamClients : clients;
  const cached = clientCache.get(bucket);
  if (cached) return cached;

  const config = getConfig(bucket);
  const client = new S3Client({
    ...(config.endpointUrl && { endpoint: config.endpointUrl }),
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: config.forcePathStyle,
    // R2 rejects aws-chunked checksum trailers; preserve Content-Length on disk streams.
    ...(streaming && { requestChecksumCalculation: 'WHEN_REQUIRED' as const }),
  });

  clientCache.set(bucket, client);
  return client;
}

/**
 * The media bucket's public base URL, or null when there isn't one.
 *
 * Never throws, unlike `getPublicUrl`: callers use this to decide *whether* to
 * serve from the CDN at all, so "not configured" is an ordinary answer rather
 * than an error. Returning null is what keeps `/static/*` proxying in local
 * dev and makes unsetting `MEDIA_PUBLIC_BASE_URL` a complete rollback.
 */
export function getMediaPublicBaseUrl(): string | null {
  if (!isBucketConfigured('media')) return null;
  try {
    return getConfig('media').publicBaseUrl;
  } catch {
    return null;
  }
}

/** The configured bucket name for a handle. */
export function getBucketName(bucket: StorageBucket): string {
  return getConfig(bucket).bucketName;
}

/**
 * Browser-reachable URL for a public object.
 *
 * Throws when the bucket has no derivable public form rather than returning a
 * URL that 401s. That is not defensive pedantry — persisting an undereferencable
 * direct-bucket URL is exactly the bug that put legacy
 * `t3.storageapi.dev/<bucket>/...` values into `board_beta_links.thumbnail`,
 * which needed a data backfill to undo. Cloudflare R2 in particular has no
 * unauthenticated URL on its S3 endpoint at all, so `<PREFIX>_PUBLIC_BASE_URL`
 * is the only correct answer there.
 */
export function getPublicUrl(bucket: StorageBucket, key: string): string {
  const config = getConfig(bucket);

  if (config.publicBaseUrl) {
    return `${config.publicBaseUrl}/${key}`;
  }

  // A prefixed bucket must DECLARE its public base; the S3 endpoint is never
  // assumed to be publicly fetchable. R2's requires SigV4 and always 401s, and
  // Tigris only serves public objects on the bucket's virtual-host domain — so
  // deriving one from the endpoint produces a URL that looks right and fails
  // for every anonymous reader.
  if (config.source === 'prefixed') {
    throw new Error(
      `Storage bucket '${bucket}' has no public URL base. Set ${BUCKET_ENV_PREFIX[bucket]}_PUBLIC_BASE_URL — ` +
        `an object-storage S3 endpoint is not publicly fetchable, so there is nothing safe to derive.`,
    );
  }

  if (config.endpointUrl) {
    if (config.forcePathStyle) {
      return `${config.endpointUrl}/${config.bucketName}/${key}`;
    }
    const endpoint = new URL(config.endpointUrl);
    return `${endpoint.protocol}//${config.bucketName}.${endpoint.host}/${key}`;
  }

  return `https://${config.bucketName}.s3.${config.region}.amazonaws.com/${key}`;
}

/**
 * Upload a file.
 *
 * `options.acl` overrides the bucket's default; pass `null` to force no ACL at
 * all. When the resolved ACL is null the `ACL` key is OMITTED from the command
 * input rather than set to undefined — R2 answers `x-amz-acl` with
 * `501 NotImplemented` for every value it doesn't support, so an ACL that
 * merely happens to be undefined is not good enough.
 */
export async function uploadToS3(
  bucket: StorageBucket,
  buffer: Buffer,
  key: string,
  contentType: string,
  options: {
    cacheControl?: string;
    acl?: ObjectCannedACL | null;
    // Sets the object's Content-Encoding (e.g. 'gzip' for a pre-compressed body
    // so a browser/CDN decompresses transparently). Omit for uncompressed bodies.
    contentEncoding?: string;
    /**
     * User metadata stored with the object (`x-amz-meta-*`), readable later
     * through `getS3ObjectMetadata`.
     *
     * The spray-wall photo handler uses it to carry the decoded pixel
     * dimensions, so `createSprayWallVersion` reads them off the stored object
     * rather than trusting a client-supplied number. Keys and values must be
     * ASCII — S3 header encoding, not ours.
     */
    metadata?: Record<string, string>;
    contentDisposition?: string;
    /** Atomic creation for immutable generated exports. */
    ifNoneMatch?: '*';
    abortSignal?: AbortSignal;
  } = {},
): Promise<{ key: string }> {
  const client = getS3Client(bucket);
  const config = getConfig(bucket);

  const input: PutObjectCommandInput = {
    Bucket: config.bucketName,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    CacheControl: options.cacheControl ?? 'public, max-age=31536000, immutable',
  };

  if (options.contentEncoding) {
    input.ContentEncoding = options.contentEncoding;
  }
  if (options.contentDisposition) input.ContentDisposition = options.contentDisposition;
  if (options.ifNoneMatch) input.IfNoneMatch = options.ifNoneMatch;

  if (options.metadata && Object.keys(options.metadata).length > 0) {
    input.Metadata = options.metadata;
  }

  const acl = options.acl === undefined ? config.defaultAcl : options.acl;
  if (acl !== null) {
    input.ACL = acl;
  }

  await client.send(new PutObjectCommand(input), { abortSignal: options.abortSignal });

  return { key };
}

/** Upload a bounded file stream without buffering recording bytes in memory. */
export async function uploadStreamToS3(
  bucket: StorageBucket,
  body: Readable,
  contentLength: number,
  key: string,
  contentType: string,
  abortSignal?: AbortSignal,
): Promise<{ key: string }> {
  const config = getConfig(bucket);
  const input: PutObjectCommandInput = {
    Bucket: config.bucketName,
    Key: key,
    Body: body,
    ContentLength: contentLength,
    ContentType: contentType,
    CacheControl: 'public, max-age=31536000, immutable',
  };
  if (config.defaultAcl !== null) input.ACL = config.defaultAcl;
  await getS3Client(bucket, true).send(new PutObjectCommand(input), { abortSignal });
  return { key };
}

/**
 * Delete a file.
 */
export async function deleteFromS3(bucket: StorageBucket, key: string): Promise<void> {
  const client = getS3Client(bucket);

  await client.send(
    new DeleteObjectCommand({
      Bucket: getConfig(bucket).bucketName,
      Key: key,
    }),
  );
}

/**
 * Copy one object into another named bucket, under a key you choose.
 *
 * Reads the body and writes it again rather than issuing `CopyObject`: the two
 * buckets are separate handles with their own endpoint, credentials and region
 * (`storage/bucket-config.ts`), and a server-side copy needs both sides to live
 * behind one set of those. Spray-wall photos are capped at 10MB, so buffering
 * one is bounded and happens on a visibility change, not on a read.
 *
 * Returns null when the SOURCE object does not exist — the caller decides
 * whether a wall with no photo yet is an error (it is not) — and throws for
 * every other failure, because a half-done promotion must not look like a
 * finished one.
 */
export async function copyObjectBetweenBuckets(
  source: StorageBucket,
  sourceKey: string,
  destination: StorageBucket,
  destinationKey: string,
  options: { contentType?: string; cacheControl?: string } = {},
): Promise<{ key: string } | null> {
  const object = await getFromS3Strict(source, sourceKey);
  if (!object) return null;

  const chunks: Buffer[] = [];
  for await (const chunk of object.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  return uploadToS3(
    destination,
    Buffer.concat(chunks),
    destinationKey,
    options.contentType ?? object.contentType ?? 'application/octet-stream',
    options.cacheControl ? { cacheControl: options.cacheControl } : {},
  );
}

/** True for the S3 shapes of "the object does not exist" (vs a read failure). */
function isS3NotFoundError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === 'NoSuchKey' ||
    candidate.name === 'NotFound' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

export type S3ObjectBody = {
  stream: Readable;
  contentType: string | undefined;
  contentLength: number | undefined;
};

/**
 * Get a file, distinguishing MISSING from BROKEN: returns null only when the
 * object genuinely does not exist (NoSuchKey / NotFound / 404); any other
 * failure (network, auth, throttling) throws. Use this when acting on "no
 * object" is destructive — e.g. the board-snapshot manifest merge, where
 * treating a transient read error as "no previous manifest" would drop every
 * other board's entries from the published manifest.
 */
export async function getFromS3Strict(
  bucket: StorageBucket,
  key: string,
  options: { signal?: AbortSignal } = {},
): Promise<S3ObjectBody | null> {
  const client = getS3Client(bucket);

  try {
    const response = await client.send(
      new GetObjectCommand({
        Bucket: getConfig(bucket).bucketName,
        Key: key,
      }),
      { abortSignal: options.signal },
    );

    if (!response.Body) {
      return null;
    }

    return {
      stream: response.Body as Readable,
      contentType: response.ContentType,
      contentLength: response.ContentLength,
    };
  } catch (error) {
    if (isS3NotFoundError(error)) {
      return null;
    }
    throw error;
  }
}

/**
 * Get a file and return the stream along with metadata. Lenient variant of
 * getFromS3Strict: returns null for not-found AND for any read error — the
 * existing caller contract (static asset serving, user-data export) treats
 * both as a cache/object miss and falls back.
 */
export async function getFromS3(bucket: StorageBucket, key: string): Promise<S3ObjectBody | null> {
  try {
    return await getFromS3Strict(bucket, key);
  } catch {
    return null;
  }
}

/**
 * Get object metadata without downloading the object body.
 */
export async function getS3ObjectMetadata(
  bucket: StorageBucket,
  key: string,
): Promise<{
  contentType: string | undefined;
  contentLength: number | undefined;
  lastModified: Date | undefined;
  /** User metadata written at upload time (`x-amz-meta-*`), lower-cased keys. */
  metadata: Record<string, string> | undefined;
} | null> {
  // Preserve the existing configuration-error contract for tolerant callers.
  getS3Client(bucket);
  try {
    return await getS3ObjectMetadataStrict(bucket, key);
  } catch {
    return null;
  }
}

/** Return null only for a missing object; outages must not trigger export generation. */
export async function getS3ObjectMetadataStrict(
  bucket: StorageBucket,
  key: string,
  options: { signal?: AbortSignal } = {},
) {
  const client = getS3Client(bucket);
  try {
    const response = await client.send(new HeadObjectCommand({ Bucket: getConfig(bucket).bucketName, Key: key }), {
      abortSignal: options.signal,
    });
    return {
      contentType: response.ContentType,
      contentLength: response.ContentLength,
      lastModified: response.LastModified,
      metadata: response.Metadata,
    };
  } catch (error) {
    if (isS3NotFoundError(error)) return null;
    throw error;
  }
}

export type S3ObjectSummary = {
  key: string;
  size: number | undefined;
  lastModified: Date | undefined;
};

/**
 * List every object under a key prefix (paginates ListObjectsV2 until done).
 * Errors propagate — callers decide whether a listing failure is fatal.
 */
export async function listS3Objects(bucket: StorageBucket, prefix: string): Promise<S3ObjectSummary[]> {
  const client = getS3Client(bucket);
  const bucketName = getConfig(bucket).bucketName;

  const objects: S3ObjectSummary[] = [];
  let continuationToken: string | undefined;
  do {
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      }),
    );
    for (const object of response.Contents ?? []) {
      if (object.Key) {
        objects.push({ key: object.Key, size: object.Size, lastModified: object.LastModified });
      }
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);

  return objects;
}

/** Extensions an avatar / gym image can have been stored under. */
const IMAGE_EXTENSIONS = ['jpg', 'png', 'gif', 'webp'] as const;

/**
 * Best-effort delete of every stale-extension object under a media key prefix.
 *
 * S3 DeleteObject is idempotent (deleting a missing key succeeds), so any error
 * here is a real failure (network/auth), not "already gone" — it's logged and
 * swallowed: the replacement is already saved, and a leftover stale-ext object
 * is unreferenced because the stored URL points at the new key.
 */
async function deleteStaleMediaExtensions(prefix: string, id: string, label: string, keepExt?: string): Promise<void> {
  const extensions = IMAGE_EXTENSIONS.filter((ext) => ext !== keepExt);

  // Each stale extension now carries its resize variants too. Missing these
  // would leave `<id>.png@64.jpg` behind after a re-upload as `<id>.jpg`, and
  // because a variant key is derived from the BASE key, that orphan is
  // unreachable rather than merely stale — it just accumulates.
  const keys = extensions.flatMap((ext) => {
    const baseKey = `${prefix}/${id}.${ext}`;
    return [baseKey, ...ALLOWED_IMAGE_SIZES.map((size) => resizedVariantKey(baseKey, size))];
  });

  await Promise.all(
    keys.map(async (key) => {
      try {
        await deleteFromS3('media', key);
      } catch (deleteError) {
        logger.warn(`Failed to delete stale ${label} ${key} from S3:`, deleteError);
      }
    }),
  );
}

/**
 * Delete a user's avatar files (the key is `avatars/<userId>.<ext>`). Called
 * AFTER a new avatar is written, with `keepExt` set to the new file's
 * extension, so a re-upload at a different extension can't leave a stale file
 * behind — and a failed replacement never destroys the existing avatar
 * (write-first, clean-after; same contract as deleteGymLogosFromS3).
 */
export async function deleteUserAvatarsFromS3(userId: string, keepExt?: string): Promise<void> {
  await deleteStaleMediaExtensions('avatars', userId, 'avatar', keepExt);
}

/**
 * Delete a gym's logo files (the key is `gym-logos/<uuid>.<ext>`). Called AFTER
 * a new logo is written, with `keepExt` set to the new file's extension, so a
 * re-upload at a different extension can't leave a stale file behind — and a
 * failed replacement never destroys the existing logo (write-first, clean-after).
 */
export async function deleteGymLogosFromS3(gymUuid: string, keepExt?: string): Promise<void> {
  await deleteStaleMediaExtensions('gym-logos', gymUuid, 'gym logo', keepExt);
}

/**
 * Delete a gym's photo files (the key is `gym-photos/<uuid>.<ext>`). Same
 * write-first, clean-after contract as deleteGymLogosFromS3.
 *
 * `keepExt` omitted deletes every extension: that's the "owner removed the
 * photo" path, which nulls gyms.image_url first and only then comes here, so a
 * failure leaves an orphaned object (recoverable) rather than a dangling URL.
 */
export async function deleteGymPhotosFromS3(gymUuid: string, keepExt?: string): Promise<void> {
  await deleteStaleMediaExtensions('gym-photos', gymUuid, 'gym photo', keepExt);
}

/**
 * How long a presigned GET stays valid, in seconds.
 *
 * Fifteen minutes is the epic's decision, and the trade-off is narrow: long
 * enough that a spray wall's photo does not expire mid-session on a slow phone,
 * short enough that a leaked URL out of a screenshot, a log line or a shared
 * debug payload stops working before it is useful to anyone. Photographs of
 * someone's home live in the `private` bucket precisely because `media` is
 * world-readable under guessable keys (`docs/operations/user-media-storage.md`), so the
 * signature IS the access control and its lifetime is the whole story.
 */
export const PRESIGNED_URL_TTL_SECONDS = 15 * 60;

/** A signed URL and the moment it stops working. */
export type PresignedObjectUrl = {
  url: string;
  /** ISO 8601. Callers hand this to clients so they can re-fetch rather than guess. */
  expiresAt: string;
};

/**
 * Mint a short-lived GET URL for a private object.
 *
 * SigV4 query signing, so the bytes are served by the bucket rather than proxied
 * through this process — which is what keeps a 4MB wall photo off the backend's
 * event loop. There is deliberately no "does this object exist" round-trip: a
 * signature over a missing key is cheap to mint and 404s honestly, and the
 * alternative would add a HEAD per hold-editor open.
 *
 * Only ever call this for a caller who has already passed the wall's visibility
 * check. A presigned URL bypasses every other gate by design.
 */
export async function presignGetObject(
  bucket: StorageBucket,
  key: string,
  ttlSeconds: number = PRESIGNED_URL_TTL_SECONDS,
  options: { contentDisposition?: string } = {},
): Promise<PresignedObjectUrl> {
  const client = getS3Client(bucket);
  const url = await getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: getConfig(bucket).bucketName,
      Key: key,
      ...(options.contentDisposition ? { ResponseContentDisposition: options.contentDisposition } : {}),
    }),
    {
      expiresIn: ttlSeconds,
    },
  );
  return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000).toISOString() };
}
