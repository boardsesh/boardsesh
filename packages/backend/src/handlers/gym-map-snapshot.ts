import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGymMapSnapshot, type EncodedGymMapSnapshot } from '../lib/gym-map-snapshot/cache';
import { getTrustedClientIp } from '../utils/client-ip';
import { logger } from '../utils/logger';
import { RateLimitError } from '../utils/rate-limiter';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';

/**
 * GET/HEAD/OPTIONS `/gyms/map/v1.json`: every pinned, public, listed gym and
 * its listed boards in one cached JSON file for the gym finder. What it holds
 * and what it leaves out: docs/data/gym-map-snapshot.md.
 *
 * Browsers keep it 5 minutes, Cloudflare 15 (then serves it stale for up to an
 * hour while it refetches), and this process rebuilds it at most every 5
 * minutes. Edits therefore show within about 25 minutes; there is no purge.
 */

export const GYM_MAP_SNAPSHOT_CACHE_CONTROL = 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600';

// Same limits as the other public JSON route (board geometry): a client needs
// one request per app open, and this bounds a flood that bypasses the edge.
const RATE_LIMIT_MAX = 120;
const SOCKET_RATE_LIMIT_MAX = 600;
const RATE_LIMIT_WINDOW_MS = 60_000;

function sendError(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  error: string,
  extra: Record<string, string> = {},
): void {
  const encoded = JSON.stringify({ error });
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(encoded),
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(req.method === 'HEAD' ? undefined : encoded);
}

/** Whether the client asked for gzip without refusing it (`gzip;q=0`). */
export function acceptsGzip(acceptEncoding: string | undefined): boolean {
  return (acceptEncoding ?? '').split(',').some((entry) => {
    const [coding, ...parameters] = entry.trim().toLowerCase().split(';');
    const refused = parameters.some((parameter) => /^\s*q=0(\.0{0,3})?\s*$/.test(parameter));
    return (coding.trim() === 'gzip' || coding.trim() === '*') && !refused;
  });
}

const opaqueTag = (tag: string): string => tag.trim().replace(/^W\//, '');

/**
 * If-None-Match uses the weak comparison (RFC 9110 §13.1.2): our ETags are
 * weak, a client may send either form back, and either coding's tag names the
 * same content.
 */
export function matchesIfNoneMatch(header: string | undefined, snapshot: EncodedGymMapSnapshot): boolean {
  if (!header) {
    return false;
  }
  const known = new Set([opaqueTag(snapshot.etag), opaqueTag(snapshot.gzipEtag)]);
  return header.split(',').some((candidate) => {
    const tag = opaqueTag(candidate);
    return tag === '*' || known.has(tag);
  });
}

export async function handleGymMapSnapshot(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Credentialless public data, identical for every caller, so `*` is both safe
  // and cache-friendly. No Access-Control-Allow-Credentials, ever.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'If-None-Match');
  res.setHeader('Access-Control-Expose-Headers', 'ETag');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Max-Age': '86400' });
    res.end();
    return;
  }

  try {
    await checkRateLimitRedis(getTrustedClientIp(req), 'gym-map-snapshot', RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
    await checkRateLimitRedis(
      req.socket.remoteAddress || 'unknown',
      'gym-map-snapshot-peer',
      SOCKET_RATE_LIMIT_MAX,
      RATE_LIMIT_WINDOW_MS,
    );
  } catch (error) {
    if (error instanceof RateLimitError) {
      sendError(req, res, 429, 'Rate limit exceeded', { 'Retry-After': String(error.retryAfterSeconds) });
      return;
    }
    throw error;
  }

  let snapshot: EncodedGymMapSnapshot;
  try {
    snapshot = await getGymMapSnapshot();
  } catch (error) {
    logger.error('[GymMapSnapshot] build failed', { error: error instanceof Error ? error.message : String(error) });
    sendError(req, res, 503, 'Gym map unavailable', { 'Retry-After': '30' });
    return;
  }

  const gzipped = acceptsGzip(req.headers['accept-encoding']);
  const validators = {
    // A snapshot built on fallen-back flags must never be kept by a shared cache.
    'Cache-Control': snapshot.shareable ? GYM_MAP_SNAPSHOT_CACHE_CONTROL : 'no-store',
    ETag: gzipped ? snapshot.gzipEtag : snapshot.etag,
    Vary: 'Accept-Encoding',
  };
  if (matchesIfNoneMatch(req.headers['if-none-match'], snapshot)) {
    res.writeHead(304, validators);
    res.end();
    return;
  }

  const body = gzipped ? snapshot.gzip : snapshot.json;
  res.writeHead(200, {
    ...validators,
    'Content-Type': 'application/json; charset=utf-8',
    ...(gzipped ? { 'Content-Encoding': 'gzip' } : {}),
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}
