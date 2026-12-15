import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

// Who is asking `/og/profile-recap/summary` (epic #8682).
//
// www's recap share page reads that route from its own server, so every
// visitor's read reaches the backend from www's address. Counted by address,
// all of them would share one bucket, and one visitor reloading a recap page
// could spend it and turn every climber's recap page into an error.
//
// So www signs each read with a key both services derive from NEXTAUTH_SECRET
// (HKDF with this file's own info string, as `profile-recap-link.ts` derives
// its key): a timestamp and an opaque tag for the visitor www saw. The backend
// then counts the visitor, never www. The tag is an HMAC of www's own limit key
// for that visitor, so no address travels in the header or lands in Redis.
//
// A header that does not verify (missing, stale, altered, no secret) is not an
// error: the request is counted by its address like any other. Mirrored by
// www's `recap-summary-caller.server.ts`; a fixed vector in both test suites
// keeps the two in step.

export const RECAP_SUMMARY_CALLER_HEADER = 'x-boardsesh-recap-caller';

const HKDF_INFO = 'boardsesh-recap-summary-caller-v1';
const SIGNATURE_PURPOSE = 'recap-summary-caller-v1';
/** How old or how far ahead a header may be: one request, plus clocks that disagree. */
const MAX_AGE_SECONDS = 120;
/** `v1.<unix seconds>.<visitor tag, or - when www saw no visitor>.<signature>` */
const HEADER_PATTERN = /^v1\.([1-9]\d{0,11})\.([A-Za-z0-9_-]{22}|-)\.([A-Za-z0-9_-]{43})$/;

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

/** www's read, verified. `visitorTag` is null when www could not tell who the visitor was. */
export type RecapSummaryCaller = { visitorTag: string | null };

/**
 * The verified caller, or null for a request that is not provably www's. Every
 * failure is the same null, and the signature compare is constant-time.
 */
export function verifyRecapSummaryCaller(
  header: string | string[] | undefined,
  now: number = Date.now(),
): RecapSummaryCaller | null {
  const key = signingKey();
  const match = typeof header === 'string' ? HEADER_PATTERN.exec(header) : null;
  if (!key || !match) {
    return null;
  }
  const [, issuedAt, visitorTag, signature] = match;
  const expected = Buffer.from(
    createHmac('sha256', key)
      .update(JSON.stringify([SIGNATURE_PURPOSE, issuedAt, visitorTag]))
      .digest('base64url'),
  );
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  if (Math.abs(Math.floor(now / 1000) - Number(issuedAt)) > MAX_AGE_SECONDS) {
    return null;
  }
  return { visitorTag: visitorTag === '-' ? null : visitorTag };
}
