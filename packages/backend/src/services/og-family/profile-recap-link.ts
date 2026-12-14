import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { backendPublicUrl } from '../../utils/public-urls';

// The owner's share link for a private profile's recap card (`/og/profile-recap`,
// epic #8682). A private profile has no public card, so the owner mints a link
// that opens exactly one card: one climber, one month or one year, one zone,
// one board, for one day.
//
// The key is HKDF-derived from NEXTAUTH_SECRET with this file's own info
// string, as `integrations/state.ts` derives its OAuth state key, so no second
// secret is deployed and a recap signature is useless anywhere else. Without
// NEXTAUTH_SECRET nothing is minted and every signed request reads as a bad
// link: the feature is off, never unsigned.
//
// The signature is HMAC-SHA256 over the exact query values, in a JSON array so
// no value can borrow another's boundary, compared in constant time as
// `cnc/download-grant.ts` compares its grants. A month link and a year link
// sign under different purposes, so neither can be replayed as the other.

const HKDF_INFO = 'boardsesh-profile-recap-share-v1';
const MONTH_SIGNATURE_PURPOSE = 'profile-recap-v1';
const YEAR_SIGNATURE_PURPOSE = 'profile-recap-year-v1';

/** A day: long enough to post the link and have friends open it, short enough that a leak expires. */
export const PROFILE_RECAP_LINK_TTL_SECONDS = 24 * 60 * 60;
/** How far a link's expiry may sit past `now + TTL`, for clocks that disagree between instances. */
const CLOCK_SKEW_SECONDS = 60;
/** Unix seconds: digits only, one spelling, so a link is one string. */
const EXP_PATTERN = /^[1-9]\d{0,11}$/;
/** base64url of a 32-byte HMAC. */
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

let cachedKey: { secret: string; key: Buffer } | null = null;

function signingKey(): Buffer | null {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) {
    return null;
  }
  if (cachedKey?.secret !== secret) {
    cachedKey = { secret, key: Buffer.from(hkdfSync('sha256', secret, '', HKDF_INFO, 32)) };
  }
  return cachedKey.key;
}

/** True when links can be minted and checked. Read at call time so tests can set it. */
export function isProfileRecapLinkConfigured(): boolean {
  return signingKey() !== null;
}

/** The span a recap card covers: one month (`YYYY-MM`) or one calendar year. Exactly one. */
export type ProfileRecapSpan = { month: string; year?: undefined } | { year: number; month?: undefined };

/** What one link opens. `timeZone` is the canonical IANA name the card reads. */
export type ProfileRecapLinkParams = ProfileRecapSpan & {
  userId: string;
  timeZone: string;
  boardType: string | null;
};

function sign(key: Buffer, params: ProfileRecapLinkParams, exp: string): string {
  // A month link signs exactly what it signed before years existed, so links minted then still open.
  const span =
    params.year === undefined
      ? [MONTH_SIGNATURE_PURPOSE, params.userId, params.month]
      : [YEAR_SIGNATURE_PURPOSE, params.userId, String(params.year)];
  const payload = JSON.stringify([...span, params.timeZone, params.boardType ?? '', exp]);
  return createHmac('sha256', key).update(payload).digest('base64url');
}

/** The span's query parameter: `month=YYYY-MM` or `year=YYYY`. */
function spanQuery(span: ProfileRecapSpan): [string, string] {
  return span.year === undefined ? ['month', span.month] : ['year', String(span.year)];
}

/**
 * The card's URL for `params`, signed for a day from `now`, or null when
 * NEXTAUTH_SECRET is missing.
 */
export function createProfileRecapLink(
  params: ProfileRecapLinkParams,
  now: number = Date.now(),
): { url: string; expiresAt: Date } | null {
  const key = signingKey();
  if (!key) {
    return null;
  }
  const exp = String(Math.floor(now / 1000) + PROFILE_RECAP_LINK_TTL_SECONDS);
  const query = new URLSearchParams([['userId', params.userId], spanQuery(params), ['timeZone', params.timeZone]]);
  if (params.boardType) {
    query.set('boardType', params.boardType);
  }
  query.set('exp', exp);
  query.set('sig', sign(key, params, exp));
  return { url: `${backendPublicUrl()}/og/profile-recap?${query.toString()}`, expiresAt: new Date(Number(exp) * 1000) };
}

/**
 * Whether `sig` signs these exact values and `exp` is still ahead. Every
 * failure is the same `false`: malformed, altered, expired, too far ahead,
 * another climber's, a month's signature on a year or the reverse, or no
 * secret configured. The route answers all of them
 * with the one 404 a private profile gets.
 */
export function verifyProfileRecapLink(
  params: ProfileRecapLinkParams,
  exp: string,
  sig: string,
  now: number = Date.now(),
): boolean {
  const key = signingKey();
  if (!key || !EXP_PATTERN.test(exp) || !SIGNATURE_PATTERN.test(sig)) {
    return false;
  }
  const expected = Buffer.from(sign(key, params, exp));
  const given = Buffer.from(sig);
  // Both are 43 characters by now, so the compare cannot throw on length.
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return false;
  }
  const expSeconds = Number(exp);
  const nowSeconds = Math.floor(now / 1000);
  return expSeconds > nowSeconds && expSeconds <= nowSeconds + PROFILE_RECAP_LINK_TTL_SECONDS + CLOCK_SKEW_SECONDS;
}
