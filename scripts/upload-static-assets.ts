import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type ListObjectsV2CommandOutput,
} from '@aws-sdk/client-s3';
import { ASSETS_STAGING_HOSTNAME, desiredR2Buckets } from '../infra/cloudflare/config';
import { STATIC_ASSET_OBJECT_KEYS, STATIC_ASSET_ORIGIN } from '../packages/shared/static-assets/src';
import type { StaticAssetManifest, StaticAssetRecord } from '../packages/shared/static-assets/src';
import {
  buildStaticAssetManifest,
  discoverStaticAssetSources,
  renderStaticAssetObjectKeyCatalogJson,
  renderStaticAssetJson,
  STATIC_ASSET_KEY_PREFIX,
} from './lib/static-asset-catalog';
import {
  assertRemoteStaticAssetAuditMetadata,
  assertRemoteStaticAssetMetadata,
  assertPublicStaticAssetHeaders,
  calculatePublicValidationDelay,
  createRequestStartLimiter,
  hasStaticAssetUploadFlag,
  isNonRetryablePublicStatus,
  planStaticAssetUploads,
  putImmutableObjectIfMissing,
  readResponseBodyWithinLimit,
  STATIC_ASSET_AUDIT_CACHE_CONTROL,
  STATIC_ASSET_AUDIT_MANIFEST_KEY,
  STATIC_ASSET_CACHE_CONTROL,
  summarizeStaticAssetManifest,
  uniqueStaticAssets,
  type RemoteStaticAsset,
  type RequestStartLimiter,
} from './lib/static-asset-upload';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_VALIDATION_ATTEMPTS = 6;
const PUBLIC_VALIDATION_REQUEST_TIMEOUT_MS = 30_000;
const SIGNED_GET_TIMEOUT_MS = 30_000;
const MAX_REQUEST_STARTS_PER_SECOND = 5;

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function currentGeneratedCatalogJson(): string {
  return `${JSON.stringify(STATIC_ASSET_OBJECT_KEYS, null, 2)}\n`;
}

function loadCurrentStaticAssetManifest(): StaticAssetManifest {
  const freshManifest = buildStaticAssetManifest(repoRoot);
  if (renderStaticAssetObjectKeyCatalogJson(freshManifest) !== currentGeneratedCatalogJson()) {
    throw new Error('Generated static asset catalog is stale; run `vp run generate:static-assets`');
  }
  return freshManifest;
}

const delay = (milliseconds: number): Promise<void> =>
  new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

interface ListRetryOptions {
  retryDelaysMs?: readonly number[];
  sleep?: (milliseconds: number) => Promise<void>;
}

/**
 * Waits before the second and third try of one listing page. R2 once answered a
 * ListObjectsV2 with a body the SDK could not parse ("XML parse error: unexpected
 * content", run 41641393063, 2026-11-03). The SDK's own retries never see that,
 * because it fails while reading the response, after the retry decision. Listing
 * is read-only, so retrying the page is safe.
 */
export const LIST_PAGE_RETRY_DELAYS_MS = [2_000, 8_000] as const;

export async function listRemoteStaticAssets(
  client: S3Client,
  bucket: string,
  beforeRequest: RequestStartLimiter,
  { retryDelaysMs = LIST_PAGE_RETRY_DELAYS_MS, sleep = delay }: ListRetryOptions = {},
): Promise<RemoteStaticAsset[]> {
  const objects: RemoteStaticAsset[] = [];
  let continuationToken: string | undefined;
  do {
    const command = new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: `${STATIC_ASSET_KEY_PREFIX}/`,
      ContinuationToken: continuationToken,
    });
    let response: ListObjectsV2CommandOutput;
    for (let attempt = 1; ; attempt += 1) {
      await beforeRequest();
      try {
        response = await client.send(command);
        break;
      } catch (error) {
        if (attempt > retryDelaysMs.length) {
          throw error;
        }
        const delayMs = retryDelaysMs[attempt - 1]!;
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`Listing stored assets failed (${reason}); retrying in ${delayMs / 1000}s.`);
        await sleep(delayMs);
      }
    }
    for (const object of response.Contents ?? []) {
      if (object.Key) {
        objects.push({ key: object.Key, bytes: object.Size });
      }
    }
    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
  } while (continuationToken);
  return objects;
}

function sourcePathsByLogicalPath(): ReadonlyMap<string, string> {
  return new Map(discoverStaticAssetSources(repoRoot).map((source) => [source.logicalPath, source.sourcePath]));
}

async function uploadAsset(
  client: S3Client,
  bucket: string,
  asset: StaticAssetRecord,
  sourcePath: string,
  beforeRequest: RequestStartLimiter,
): Promise<boolean> {
  const contents = readFileSync(resolve(repoRoot, sourcePath));
  const digest = createHash('sha256').update(contents).digest();
  if (digest.toString('hex') !== asset.sha256) {
    throw new Error(`Static asset changed during upload: ${sourcePath}`);
  }
  return putImmutableObjectIfMissing(async () => {
    await beforeRequest();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: asset.objectKey,
        Body: contents,
        ContentType: asset.contentType,
        CacheControl: STATIC_ASSET_CACHE_CONTROL,
        ChecksumSHA256: digest.toString('base64'),
        IfNoneMatch: '*',
      }),
    );
  });
}

export async function validateRemoteAsset(
  client: S3Client,
  bucket: string,
  asset: StaticAssetRecord,
  beforeRequest: RequestStartLimiter,
): Promise<void> {
  await beforeRequest();
  const response = await client.send(
    new HeadObjectCommand({ Bucket: bucket, Key: asset.objectKey, ChecksumMode: 'ENABLED' }),
  );
  let downloadedContents: Uint8Array | undefined;
  if (!response.ChecksumSHA256) {
    console.log(`S3 HEAD checksum missing for ${asset.logicalPath}; hashing signed GET bytes.`);
    await beforeRequest();
    const signal = AbortSignal.timeout(SIGNED_GET_TIMEOUT_MS);
    const download = await client.send(new GetObjectCommand({ Bucket: bucket, Key: asset.objectKey }), {
      abortSignal: signal,
    });
    if (!download.Body) {
      throw new Error(`S3 GET body missing for ${asset.logicalPath}`);
    }
    downloadedContents = await readResponseBodyWithinLimit(
      new Response(download.Body.transformToWebStream()),
      asset.bytes,
      signal,
    );
  }
  assertRemoteStaticAssetMetadata(
    asset,
    {
      bytes: response.ContentLength,
      contentType: response.ContentType,
      cacheControl: response.CacheControl,
      checksumSha256: response.ChecksumSHA256,
    },
    downloadedContents,
  );
}

/**
 * How many objects get the Origin-less CORS probe below.
 *
 * Sampled rather than exhaustive: this is one extra round trip per object and
 * the whole job runs inside a 10-minute bound. The header is set by a zone-wide
 * rule, not per object, so a sample proves it as well as a sweep would.
 */
const CORS_PROBE_SAMPLE_SIZE = 5;

/**
 * Prove the CORS header is present on a request that carries NO `Origin`.
 *
 * This is the direct test of the failure that motivated the transform rule.
 * Measured 2026-09-15: Tigris sends `access-control-allow-origin: *` on every
 * response; R2 sends it only in reply to a request that carried `Origin`. The
 * board art is loaded both ways — `<img src>` sends no Origin, while
 * the Expo worker in packages/mobile/public/wasm/board-render.worker.js
 * does a real `fetch()` — and Cloudflare does not key its cache on `Vary` below
 * Enterprise, so the header-less copy can be served to the `fetch()`. It fails
 * CORS, the failure is swallowed as a `console.warn`, and the board renders with
 * no background for as long as that colo holds the object: a year, given
 * `immutable`, with no purge tooling on this token.
 *
 * The per-asset validation above deliberately sends `Origin`, so it cannot see
 * this. This can.
 */
export async function assertCorsHeaderWithoutOrigin(
  assets: readonly StaticAssetRecord[],
  beforeRequest: RequestStartLimiter,
  // Injected so the probe's contract is testable without a network: the whole
  // point of it is the request shape (no Origin header) and the assertion, and
  // both are worth pinning.
  fetchImpl: typeof fetch = fetch,
  origin: string = resolvePublicStaticAssetOrigin(),
): Promise<void> {
  for (const asset of assets.slice(0, CORS_PROBE_SAMPLE_SIZE)) {
    // Same retry envelope as validatePublicAsset, and for the same reason: this
    // runs inside sync-static-assets, which gates every downstream production
    // job, so one transient 429 or 5xx from the edge must not reject an
    // otherwise-valid deploy.
    //
    // The distinction that matters: a transport failure is retried, but a
    // SUCCESSFUL response missing the header fails immediately. That is a
    // configuration error, not a blip, and retrying it would only delay the
    // message by the full backoff ladder.
    let lastError: unknown;
    for (let attempt = 1; attempt <= PUBLIC_VALIDATION_ATTEMPTS; attempt += 1) {
      try {
        await beforeRequest();
        const response = await fetchImpl(`${origin}/${asset.objectKey}`, {
          signal: AbortSignal.timeout(PUBLIC_VALIDATION_REQUEST_TIMEOUT_MS),
        });
        if (!response.ok) {
          const httpError = new Error(`CORS probe for ${asset.logicalPath} failed: HTTP ${response.status}`);
          if (isNonRetryablePublicStatus(response.status)) {
            throw Object.assign(httpError, { nonRetryable: true });
          }
          throw httpError;
        }
        // Drain rather than leak the socket; the body is not what is being checked.
        await response.arrayBuffer();
        if (response.headers.get('access-control-allow-origin') !== '*') {
          throw Object.assign(
            new Error(
              `Public asset ${asset.logicalPath} answered a request with no Origin header and no ` +
                'Access-Control-Allow-Origin. That response is cacheable, and the board-render worker fetches ' +
                'these URLs cross-origin — it would fail CORS against the cached copy and boards would render ' +
                'with no background. Check the assets CORS response-header rule in infra/cloudflare/config.ts.',
            ),
            { nonRetryable: true },
          );
        }
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (error && typeof error === 'object' && 'nonRetryable' in error) {
          break;
        }
        if (attempt < PUBLIC_VALIDATION_ATTEMPTS) {
          await delay(calculatePublicValidationDelay(attempt));
        }
      }
    }
    if (lastError) {
      throw lastError;
    }
  }
  console.log(
    `CORS probe: ${Math.min(CORS_PROBE_SAMPLE_SIZE, assets.length)} object(s) send ACAO without an Origin header.`,
  );
}

/**
 * Where the public read validation points.
 *
 * Defaults to the baked catalogue origin. `STATIC_ASSETS_PUBLIC_BASE_URL`
 * overrides it so the R2 bucket can be published and fully validated through a
 * staging hostname — all 365 objects, signed HEAD and public GET, SHA-256, MIME,
 * cache headers and CORS — while every reader is still on Tigris. That dry run
 * is the gate on the cutover.
 *
 * `scripts/__tests__/static-asset-deploy-origin.test.ts` asserts the production
 * workflow never sets it, so a staging value cannot leak into a real publish.
 */
export function resolvePublicStaticAssetOrigin(environment: Record<string, string | undefined> = process.env): string {
  const override = environment.STATIC_ASSETS_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  return override || STATIC_ASSET_ORIGIN;
}

/**
 * Whether the public origin is expected to be served by Cloudflare.
 *
 * Desired R2 custom domains and the explicitly retained staging hostname must
 * prove Cloudflare delivery during publication and migration verification.
 */
export function expectsCloudflareOrigin(origin: string): boolean {
  const hostname = (() => {
    try {
      return new URL(origin).hostname;
    } catch {
      return '';
    }
  })();
  return hostname === ASSETS_STAGING_HOSTNAME || desiredR2Buckets.some((bucket) => bucket.customDomain === hostname);
}

export async function validatePublicAsset(
  asset: StaticAssetRecord,
  beforeRequest: RequestStartLimiter,
  fetchImpl: typeof fetch = fetch,
  origin: string = resolvePublicStaticAssetOrigin(),
): Promise<void> {
  const url = `${origin}/${asset.objectKey}`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= PUBLIC_VALIDATION_ATTEMPTS; attempt += 1) {
    try {
      await beforeRequest();
      const signal = AbortSignal.timeout(PUBLIC_VALIDATION_REQUEST_TIMEOUT_MS);
      const response = await fetchImpl(url, {
        headers: { Origin: 'https://www.boardsesh.com' },
        // A half-open CDN connection must not hold the serialized production
        // deployment indefinitely. Each aborted attempt follows the same
        // bounded retry path as other transient network failures.
        signal,
      });
      if (!response.ok) {
        const httpError = new Error(`HTTP ${response.status}`);
        if (isNonRetryablePublicStatus(response.status)) {
          throw Object.assign(httpError, { nonRetryable: true });
        }
        throw httpError;
      }
      assertPublicStaticAssetHeaders(asset, response.headers, { expectCloudflare: expectsCloudflareOrigin(origin) });
      const contents = await readResponseBodyWithinLimit(response, asset.bytes, signal);
      if (contents.byteLength !== asset.bytes) {
        throw new Error(`Byte-length mismatch: expected ${asset.bytes}, received ${contents.byteLength}`);
      }
      const sha256 = createHash('sha256').update(contents).digest('hex');
      if (sha256 !== asset.sha256) {
        throw new Error(`SHA-256 mismatch: expected ${asset.sha256}, received ${sha256}`);
      }
      return;
    } catch (error) {
      lastError = error;
      if (error && typeof error === 'object' && 'nonRetryable' in error) {
        break;
      }
      if (attempt < PUBLIC_VALIDATION_ATTEMPTS) {
        await delay(calculatePublicValidationDelay(attempt));
      }
    }
  }
  throw new Error(`Public CDN validation failed for ${asset.logicalPath}: ${String(lastError)}`);
}

async function uploadAuditManifest(
  client: S3Client,
  bucket: string,
  manifest: StaticAssetManifest,
  beforeRequest: RequestStartLimiter,
): Promise<void> {
  const contents = Buffer.from(renderStaticAssetJson(manifest));
  const checksumSha256 = createHash('sha256').update(contents).digest('base64');
  await beforeRequest();
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: STATIC_ASSET_AUDIT_MANIFEST_KEY,
      Body: contents,
      ContentType: 'application/json',
      CacheControl: STATIC_ASSET_AUDIT_CACHE_CONTROL,
      ChecksumSHA256: checksumSha256,
    }),
  );
  await beforeRequest();
  const response = await client.send(
    new HeadObjectCommand({ Bucket: bucket, Key: STATIC_ASSET_AUDIT_MANIFEST_KEY, ChecksumMode: 'ENABLED' }),
  );
  assertRemoteStaticAssetAuditMetadata(
    { bytes: contents.byteLength, checksumSha256 },
    {
      bytes: response.ContentLength,
      contentType: response.ContentType,
      cacheControl: response.CacheControl,
      checksumSha256: response.ChecksumSHA256,
    },
  );
}

async function main(): Promise<void> {
  const manifest = loadCurrentStaticAssetManifest();
  if (hasStaticAssetUploadFlag(process.argv, '--dry-run')) {
    const summary = summarizeStaticAssetManifest(manifest);
    console.log(
      `Dry run: catalog is current (${summary.records} records, ${summary.uniqueObjects} unique objects, ${summary.uniqueBytes} unique bytes); no remote requests performed.`,
    );
    return;
  }
  const bucket = requiredEnvironment('STATIC_ASSETS_S3_BUCKET_NAME');
  const endpoint = requiredEnvironment('STATIC_ASSETS_AWS_ENDPOINT_URL');
  const region = requiredEnvironment('STATIC_ASSETS_AWS_REGION');
  const accessKeyId = requiredEnvironment('STATIC_ASSETS_AWS_ACCESS_KEY_ID');
  const secretAccessKey = requiredEnvironment('STATIC_ASSETS_AWS_SECRET_ACCESS_KEY');
  const client = new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 5,
    retryMode: 'adaptive',
  });
  const beforeRequest = createRequestStartLimiter(MAX_REQUEST_STARTS_PER_SECOND);

  const remoteObjects = await listRemoteStaticAssets(client, bucket, beforeRequest);
  const plan = planStaticAssetUploads(manifest, remoteObjects);
  if (plan.corrupt.length > 0) {
    const detail = plan.corrupt
      .map(({ asset, remoteBytes }) => `${asset.objectKey}: local=${asset.bytes}, remote=${remoteBytes ?? 'unknown'}`)
      .join('\n');
    throw new Error(`Content-addressed static assets have unexpected remote sizes:\n${detail}`);
  }

  const sourcePaths = sourcePathsByLogicalPath();
  let uploadedCount = 0;
  for (const [assetIndex, asset] of plan.missing.entries()) {
    const sourcePath = sourcePaths.get(asset.logicalPath);
    if (!sourcePath) {
      throw new Error(`No source path for static asset: ${asset.logicalPath}`);
    }
    console.log(`[${assetIndex + 1}/${plan.missing.length}] Uploading ${asset.logicalPath}`);
    const uploaded = await uploadAsset(client, bucket, asset, sourcePath, beforeRequest);
    if (uploaded) {
      uploadedCount += 1;
    } else {
      console.log(`${asset.logicalPath} appeared during sync; validating the existing object.`);
    }
  }

  const validationAssets = uniqueStaticAssets(manifest);
  if (validationAssets.length === 0) {
    throw new Error('Static asset catalog is empty');
  }
  for (const [assetIndex, asset] of validationAssets.entries()) {
    if (assetIndex % 25 === 0 || assetIndex === validationAssets.length - 1) {
      console.log(`[${assetIndex + 1}/${validationAssets.length}] Validating immutable catalog objects`);
    }
    await validateRemoteAsset(client, bucket, asset, beforeRequest);
    await validatePublicAsset(asset, beforeRequest);
  }
  await assertCorsHeaderWithoutOrigin(validationAssets, beforeRequest);
  // Publication marker is deliberately last: seeing this audit catalog means
  // every newly referenced immutable object passed both S3 and public-CDN QA.
  await uploadAuditManifest(client, bucket, manifest, beforeRequest);
  console.log(`Static asset sync complete: ${uploadedCount} uploaded, ${remoteObjects.length} already stored.`);
}

// Guarded so the module can be imported for its pure helpers without running a
// publish — same boundary as scripts/cloudflare-apply.ts. Without it, importing
// this file from a test exits the whole vitest worker on the first missing
// credential.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
