import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import {
  RECAP_SHARE_BOARD_PARAM,
  RECAP_SHARE_EXPIRY_PARAM,
  RECAP_SHARE_SIGNATURE_PARAM,
  RECAP_SHARE_TIME_ZONE_PARAM,
} from '@/app/lib/profile-recap-share-capability';

/**
 * Reading and writing the URL of a climber's shared month,
 * `/profile/{userId}/recap/{YYYY-MM}?tz=…[&board=…][&exp=…&sig=…]`.
 *
 * Every value is checked here before the backend sees it, and only checked
 * values are written back out, so a tracking param or a stray value never
 * reaches the backend, the canonical URL or the image URL. The backend checks
 * everything again; this is the page's own shape, not the security boundary.
 */

/** The backend's own user id shape (`OG_USER_ID_PATTERN`). */
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
/** A month recap. A year (`2026`) is not open yet; it 404s like any other bad period. */
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** An IANA zone's spelling: `Europe/Amsterdam`, `America/Argentina/Buenos_Aires`, `Etc/GMT+5`, `UTC`. */
const TIME_ZONE_PATTERN = /^[A-Za-z0-9_+\-/]{1,64}$/;
/** Unix seconds, one spelling (`profile-recap-link.ts`). */
const EXPIRY_PATTERN = /^[1-9]\d{0,11}$/;
/** base64url of a 32-byte HMAC (`profile-recap-link.ts`). */
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const FALLBACK_TIME_ZONE = 'UTC';

export type RecapShareSignature = { exp: string; sig: string };

/** One shared month, every value already checked. */
export type RecapShareRequest = {
  userId: string;
  month: string;
  timeZone: string;
  boardType: string | null;
  /** The owner's signature, carried through untouched; null on a public link. */
  signature: RecapShareSignature | null;
};

/** What Next hands a page as `searchParams`. */
export type RawSearchParams = Record<string, string | string[] | undefined>;

/** The first value of a param that may repeat, as `URLSearchParams.get` reads it. */
function firstValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
}

/** The zone's canonical name, or UTC for anything the runtime does not know. */
function canonicalTimeZone(value: string | null): string {
  if (!value || !TIME_ZONE_PATTERN.test(value)) {
    return FALLBACK_TIME_ZONE;
  }
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

function isSupportedBoard(value: string): boolean {
  return (SUPPORTED_BOARDS as readonly string[]).includes(value);
}

/**
 * The request a page URL names, or null for the page's 404.
 *
 * Unsigned, a bad or missing zone reads as UTC and a bad board as every board:
 * a hand-edited public link still shows the month, never an error. Signed, the
 * zone and board are part of what the owner signed, so they pass through
 * exactly as written and a value that cannot be what the backend signed is the
 * 404. Half a signature is no signature and is also the 404, the same answer a
 * private profile gets, so a broken link says nothing about the climber.
 */
export function parseRecapShareRequest(
  userId: string,
  period: string,
  searchParams: RawSearchParams,
): RecapShareRequest | null {
  if (!USER_ID_PATTERN.test(userId) || !MONTH_PATTERN.test(period)) {
    return null;
  }
  const rawTimeZone = firstValue(searchParams[RECAP_SHARE_TIME_ZONE_PARAM]);
  const rawBoard = firstValue(searchParams[RECAP_SHARE_BOARD_PARAM]);
  const exp = firstValue(searchParams[RECAP_SHARE_EXPIRY_PARAM]);
  const sig = firstValue(searchParams[RECAP_SHARE_SIGNATURE_PARAM]);

  if (exp === null && sig === null) {
    return {
      userId,
      month: period,
      timeZone: canonicalTimeZone(rawTimeZone),
      boardType: rawBoard && isSupportedBoard(rawBoard) ? rawBoard : null,
      signature: null,
    };
  }

  if (
    exp === null ||
    sig === null ||
    !EXPIRY_PATTERN.test(exp) ||
    !SIGNATURE_PATTERN.test(sig) ||
    rawTimeZone === null ||
    !TIME_ZONE_PATTERN.test(rawTimeZone) ||
    (rawBoard !== null && !isSupportedBoard(rawBoard))
  ) {
    return null;
  }
  return { userId, month: period, timeZone: rawTimeZone, boardType: rawBoard, signature: { exp, sig } };
}

/** The query `/og/profile-recap` and its `/summary` read, from checked values only. */
export function recapBackendParams(request: RecapShareRequest): Record<string, string> {
  const params: Record<string, string> = {
    userId: request.userId,
    month: request.month,
    timeZone: request.timeZone,
  };
  if (request.boardType) {
    params.boardType = request.boardType;
  }
  if (request.signature) {
    params.exp = request.signature.exp;
    params.sig = request.signature.sig;
  }
  return params;
}

/**
 * The zone as a query value: percent-encoded except its slashes, which are
 * legal in a query and keep `Europe/Amsterdam` readable. A `+` (`Etc/GMT+5`)
 * is still encoded, since a raw one reads back as a space.
 */
function encodeTimeZone(timeZone: string): string {
  return encodeURIComponent(timeZone).replace(/%2F/g, '/');
}

/**
 * The page's own path and query, without a locale prefix: the canonical URL,
 * `og:url` and the shape the app shares. Checked values only, so `utm_*` and
 * friends never land in it. A signed link keeps its signature: a chat app
 * re-reads `og:url`, and without the signature that read is the 404.
 */
export function recapSharePath(request: RecapShareRequest): string {
  const query = [`${RECAP_SHARE_TIME_ZONE_PARAM}=${encodeTimeZone(request.timeZone)}`];
  if (request.boardType) {
    query.push(`${RECAP_SHARE_BOARD_PARAM}=${request.boardType}`);
  }
  if (request.signature) {
    query.push(`${RECAP_SHARE_EXPIRY_PARAM}=${request.signature.exp}`);
    query.push(`${RECAP_SHARE_SIGNATURE_PARAM}=${request.signature.sig}`);
  }
  return `/profile/${request.userId}/recap/${request.month}?${query.join('&')}`;
}
