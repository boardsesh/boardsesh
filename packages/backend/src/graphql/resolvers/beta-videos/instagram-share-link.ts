import {
  INSTAGRAM_URL_REGEX,
  isInstagramShareUrl,
  normalizeBetaVideoUrl,
  type ConnectionContext,
} from '@boardsesh/shared-schema';
import { InstagramBetaValidationError } from '../../../utils/instagram-beta-validation';
import { logger } from '../../../utils/logger';
import { applyRateLimit } from '../shared/helpers';

// Instagram's "Copy link" on a reel produces `instagram.com/share/<token>`. The
// token is a per-share redirect handle, not the reel's shortcode: Instagram
// answers it with a 302 to `/reel/<shortcode>/?...`. Dedup (`video_identity`),
// the S3 thumbnail key and the public-post check all key on the shortcode, so we
// resolve the handle once, here, and store the permalink.

const RESOLVE_TIMEOUT_MS = 4000;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
// One line per attempt, `outcome` = resolved | no-redirect | not-permalink | error,
// so production logs give the share-link failure rate.
const RESOLVE_LOG = '[instagram-share-link] resolve';

const SHARE_LINK_UNRESOLVED_ERROR =
  "We couldn't open this Instagram share link. Try again in a minute, or open the reel in a browser and paste that address.";

/** A fixed label for where a non-permalink redirect went, so no URL or share token reaches the logs. */
function redirectKind(target: URL): 'unsupported-browser' | 'login' | 'share' | 'other' {
  if (target.hostname === 'www.facebook.com' && target.pathname.startsWith('/unsupportedbrowser')) {
    return 'unsupported-browser';
  }
  if (target.pathname.startsWith('/accounts/login')) {
    return 'login';
  }
  if (target.pathname.startsWith('/share/')) {
    return 'share';
  }
  return 'other';
}

/**
 * Follow one redirect from an Instagram share link and return the permalink it
 * points at, with the tracking query stripped. Returns null for anything else
 * (non-redirect, login wall, a redirect off Instagram, a network error).
 *
 * Redirects are NOT followed automatically: the only hop we trust is the first
 * one, and only if it lands on an Instagram permalink. The request host is fixed
 * by `isInstagramShareUrl`, so a user-supplied URL can never aim this fetch at
 * another host.
 */
export async function resolveInstagramShareUrl(url: string): Promise<string | null> {
  if (!isInstagramShareUrl(url)) {
    return null;
  }
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
    // We only need the Location header; drop the body so the socket is freed.
    void res.body?.cancel().catch(() => {});
    const location = REDIRECT_STATUSES.has(res.status) ? res.headers.get('location') : null;
    if (!location) {
      logger.warn(RESOLVE_LOG, { outcome: 'no-redirect', status: res.status });
      return null;
    }
    const target = new URL(location, url);
    if (!INSTAGRAM_URL_REGEX.test(target.toString())) {
      logger.warn(RESOLVE_LOG, { outcome: 'not-permalink', status: res.status, target: redirectKind(target) });
      return null;
    }
    logger.info(RESOLVE_LOG, { outcome: 'resolved' });
    return normalizeBetaVideoUrl(target.toString());
  } catch (err) {
    logger.warn(RESOLVE_LOG, { outcome: 'error', error: err instanceof Error ? err.name : 'unknown' });
    return null;
  }
}

/**
 * The form a beta-video URL is stored in. Instagram share links are resolved to
 * the reel permalink (rate-limited, since each one is an outbound fetch); every
 * other URL just has its Instagram tracking params stripped. Throws a
 * user-facing InstagramBetaValidationError when a share link can't be resolved.
 */
export async function canonicalizeBetaVideoUrl(ctx: ConnectionContext, url: string): Promise<string> {
  if (!isInstagramShareUrl(url)) {
    return normalizeBetaVideoUrl(url);
  }
  await applyRateLimit(ctx, 30, 'beta-link-share-resolve');
  const resolved = await resolveInstagramShareUrl(url);
  if (!resolved) {
    throw new InstagramBetaValidationError(SHARE_LINK_UNRESOLVED_ERROR);
  }
  return resolved;
}
