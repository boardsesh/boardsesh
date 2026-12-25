import type { IncomingMessage, ServerResponse } from 'node:http';
import { APPLE_APP_ID, getCertFingerprints } from '@boardsesh/shared-schema/app-links';
import { parseSharePath, parseShortLink, SHORT_LINK_HOST, SHORT_LINK_PREFIXES } from '@boardsesh/play-view/short-links';
import { issuePublicShare, resolvePublicShare } from '../services/public-share-links';
import { observePublicShare } from '../services/public-share-usage';
import { getTrustedClientIp } from '../utils/client-ip';
import { logger } from '../utils/logger';
import { RateLimitError } from '../utils/rate-limiter';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { applyCorsHeaders } from './cors';
import { readJsonBody, sendJson } from './http-utils';

const SITE = 'https://www.boardsesh.com';
const SHARE_ORIGIN = `https://${SHORT_LINK_HOST}`;
const API = '/share-links';

function unavailable(res: ServerResponse): void {
  sendJson(res, 404, { error: 'Not found' });
}

// One budget across the app and redirects, independent of caller credentials.
async function limited(req: IncomingMessage, res: ServerResponse, run: () => Promise<void>): Promise<void> {
  const writing = req.method === 'POST';
  const bucket = writing ? 'share-create' : 'share-open';
  try {
    await checkRateLimitRedis(getTrustedClientIp(req), bucket, writing ? 60 : 240, 60_000);
    await checkRateLimitRedis(req.socket.remoteAddress ?? 'unknown', bucket + '-peer', writing ? 600 : 2400, 60_000);
    await run();
  } catch (error) {
    if (error instanceof RateLimitError) {
      return sendJson(res, 429, { error: 'Rate limit exceeded' }, { 'Retry-After': String(error.retryAfterSeconds) });
    }
    // Query errors can contain the original parameters.
    logger.warn('Public share unavailable', {
      operation: bucket,
      errorType: error instanceof Error ? error.name : 'unknown',
    });
    sendJson(res, 503, { error: 'Share unavailable' }, { 'Retry-After': '5' });
  }
}

async function readTarget(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return null;
  }
  try {
    const body: unknown = JSON.parse(await readJsonBody(req, 4096));
    if (!body || typeof body !== 'object' || !('path' in body) || typeof body.path !== 'string') {
      return null;
    }
    return parseSharePath(body.path);
  } catch {
    return null;
  }
}

/** The app uses its usual backend origin. The short hostname never accepts writes. */
export async function handleShareLinksApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  // Invitations are not share links: route them before the share-link counts start.
  const invitation = /^\/share-links\/r\/([a-zA-Z0-9]{1,32})$/.exec(url.pathname);
  if (invitation && (req.method === 'GET' || req.method === 'HEAD')) {
    return redirectInvitation(req, res, invitation[1]);
  }
  const observation = observePublicShare(res, req.method === 'POST' ? 'issue' : 'lookup');
  if (url.pathname === API && req.method === 'POST') {
    return limited(req, res, async () => {
      const target = await readTarget(req);
      if (!target) {
        observation.invalid = true;
        return unavailable(res);
      }
      const shortUrl = await issuePublicShare(target);
      if (!shortUrl) {
        return unavailable(res);
      }
      sendJson(res, 200, { url: shortUrl });
    });
  }
  const path = parseShortLink(SHARE_ORIGIN + url.pathname.slice(API.length));
  if (req.method !== 'GET' || !path) {
    observation.invalid = true;
    return unavailable(res);
  }
  return limited(req, res, async () => {
    const destination = await resolvePublicShare(path);
    if (!destination) {
      return unavailable(res);
    }
    sendJson(res, 200, destination);
  });
}

function redirect(res: ServerResponse, path: string): void {
  res.writeHead(302, { Location: SITE + path, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

/** A separate, exhaustive dispatcher. Never delegate an unknown route to the application. */
export async function handleShareHost(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const readable = req.method === 'GET' || req.method === 'HEAD';
  if (readable && url.pathname === '/') {
    return redirect(res, '/');
  }
  const cache = { 'Cache-Control': 'public, max-age=3600' };
  if (readable && url.pathname === '/.well-known/apple-app-site-association') {
    const paths = SHORT_LINK_PREFIXES.map((prefix) => `/${prefix}/*`);
    // Enable association only after compatible iOS clients have shipped.
    if (process.env.REFERRAL_IOS_UNIVERSAL_LINKS === 'true') {
      paths.push('/r/*');
    }
    return sendJson(res, 200, { applinks: { apps: [], details: [{ appID: APPLE_APP_ID, paths }] } }, cache);
  }
  if (readable && url.pathname === '/.well-known/assetlinks.json') {
    return sendJson(
      res,
      200,
      [
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.boardsesh.app',
            sha256_cert_fingerprints: getCertFingerprints(process.env.ANDROID_APP_LINK_CERT_FINGERPRINTS),
          },
        },
      ],
      cache,
    );
  }
  const referral = /^\/r\/([A-Za-z0-9]{1,32})$/.exec(url.pathname);
  if (readable && referral) {
    return redirectInvitation(req, res, referral[1]);
  }
  const observation = observePublicShare(res, 'redirect');
  const path = parseShortLink(SHARE_ORIGIN + url.pathname);
  if (!readable || !path) {
    observation.invalid = true;
    return unavailable(res);
  }
  return limited(req, res, async () => {
    const destination = await resolvePublicShare(path);
    if (!destination) {
      return unavailable(res);
    }
    redirect(res, destination.path);
  });
}

/** Both public hosts use the same rate limit, database lookup and store handoff. */
function redirectInvitation(req: IncomingMessage, res: ServerResponse, name: string) {
  return limited(req, res, async () => {
    const { resolveInvitation } = await import('../services/referrals/redirect');
    const destination = await resolveInvitation(name.toLowerCase(), req.headers['user-agent'] ?? '');
    if (!destination) {
      return unavailable(res);
    }
    res.writeHead(302, {
      Location: destination,
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, follow',
    });
    res.end();
  });
}
