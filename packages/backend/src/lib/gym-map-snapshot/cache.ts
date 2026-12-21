import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { constants as zlibConstants, gzip } from 'node:zlib';
import { logger } from '../../utils/logger';
import { singleFlight } from '../../utils/single-flight';
import { resolveAnonymousBoardVisibility } from './anonymous-board-flags';
import { encodeGymMapSnapshot } from './encode';
import { loadGymMapRows } from './query';

const gzipAsync = promisify(gzip);

/** How long one process serves a built snapshot before reading the database again. */
export const GYM_MAP_SNAPSHOT_TTL_MS = 5 * 60 * 1000;
/** A snapshot built on fallen-back flags is rebuilt sooner, so it recovers within a minute. */
export const GYM_MAP_SNAPSHOT_FALLBACK_TTL_MS = 60 * 1000;

export type EncodedGymMapSnapshot = {
  json: Buffer;
  gzip: Buffer;
  /**
   * Weak validators, one per content coding, hashed from the content without
   * `generatedAt`: every replica and every restart names unchanged content the
   * same way, while the bytes differ in that one field, hence weak.
   */
  etag: string;
  gzipEtag: string;
  /** Every board launch flag was decided, so shared caches may keep it. */
  shareable: boolean;
  expiresAt: number;
  /** Hash of the content without `generatedAt`. The ETags come from it, and an unchanged rebuild keeps its bytes. */
  contentHash: string;
  generatedAt: string;
};

let current: EncodedGymMapSnapshot | null = null;

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('base64url');
}

async function buildGymMapSnapshot(): Promise<EncodedGymMapSnapshot> {
  const startedAt = Date.now();
  const [rows, visibility] = await Promise.all([loadGymMapRows(), resolveAnonymousBoardVisibility()]);
  const snapshot = encodeGymMapSnapshot({ ...rows, visibilityFlags: visibility.flags, generatedAt: '' });
  const contentHash = sha256(JSON.stringify(snapshot)).slice(0, 32);
  const ttl = visibility.shareable ? GYM_MAP_SNAPSHOT_TTL_MS : GYM_MAP_SNAPSHOT_FALLBACK_TTL_MS;

  // Same content as last time: keep its bytes and generatedAt, and skip the gzip.
  const previous = current;
  if (previous && previous.contentHash === contentHash) {
    return { ...previous, shareable: visibility.shareable, expiresAt: Date.now() + ttl };
  }

  const generatedAt = new Date().toISOString();
  const json = Buffer.from(JSON.stringify({ ...snapshot, generatedAt }));
  const compressed = await gzipAsync(json, { level: zlibConstants.Z_BEST_COMPRESSION });
  logger.info('[GymMapSnapshot] built', {
    gyms: snapshot.gyms.length,
    bytes: json.length,
    gzipBytes: compressed.length,
    shareable: visibility.shareable,
    durationMs: Date.now() - startedAt,
  });
  return {
    json,
    gzip: compressed,
    etag: `W/"${contentHash}"`,
    gzipEtag: `W/"${contentHash}-gz"`,
    shareable: visibility.shareable,
    expiresAt: Date.now() + ttl,
    contentHash,
    generatedAt,
  };
}

/**
 * The snapshot this process serves. Built at most once per TTL: concurrent
 * callers during a rebuild share one build, and a failed build is not kept,
 * so the next request tries again.
 */
export async function getGymMapSnapshot(): Promise<EncodedGymMapSnapshot> {
  if (current && current.expiresAt > Date.now()) {
    return current;
  }
  return singleFlight('gym-map-snapshot', async () => {
    current = await buildGymMapSnapshot();
    return current;
  });
}

/** Tests only: forget the built snapshot. */
export function resetGymMapSnapshotCacheForTests(): void {
  current = null;
}
