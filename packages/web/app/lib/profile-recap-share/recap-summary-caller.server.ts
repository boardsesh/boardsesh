import 'server-only';
import { createHmac, hkdfSync } from 'node:crypto';
import { CLOUDFLARE_ORIGIN_PROOF_HEADER, cloudflareVisitorRateLimitKey } from '@/app/lib/auth/trusted-client-ip.server';

// www's signature on its reads of the backend's `/og/profile-recap/summary`.
//
// The page reads that route from this server, so the backend sees www's
// address for every visitor. Counted that way all visitors share one bucket,
// and one of them reloading a recap page could spend it for everyone. This
// header tells the backend the read is www's and which visitor it is for, so
// the backend counts the visitor. Protocol and reasoning:
// packages/backend/src/services/og-family/recap-summary-caller.ts, which this
// mirrors; a fixed vector in both test suites keeps the two in step.
//
// The visitor travels as an HMAC of this server's own limit key for them
// (`cloudflareVisitorRateLimitKey`), never as an address.

export const RECAP_SUMMARY_CALLER_HEADER = 'x-boardsesh-recap-caller';

const HKDF_INFO = 'boardsesh-recap-summary-caller-v1';
const SIGNATURE_PURPOSE = 'recap-summary-caller-v1';
const VISITOR_TAG_PURPOSE = 'recap-summary-visitor-v1';
const VISITOR_TAG_LENGTH = 22;
/** The headers the visitor's limit key is read from; nothing else of the request is looked at. */
const VISITOR_HEADERS = ['x-forwarded-for', 'cf-connecting-ip', CLOUDFLARE_ORIGIN_PROOF_HEADER] as const;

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

function hmac(key: Buffer, payload: readonly string[]): string {
  return createHmac('sha256', key).update(JSON.stringify(payload)).digest('base64url');
}

/** The visitor's limit key as this server resolves it, or null when no trusted hop names one. */
function visitorLimitKey(requestHeaders: Headers): string | null {
  const picked = new Headers();
  for (const name of VISITOR_HEADERS) {
    const value = requestHeaders.get(name);
    if (value !== null) {
      picked.set(name, value);
    }
  }
  return cloudflareVisitorRateLimitKey(new Request('https://www.boardsesh.com/profile/recap', { headers: picked }));
}

/**
 * The header for one summary read, or nothing when NEXTAUTH_SECRET is unset
 * (the backend then counts the read by address, as it did before this existed).
 */
export function recapSummaryCallerHeaders(requestHeaders: Headers, now: number = Date.now()): Record<string, string> {
  const key = signingKey();
  if (!key) {
    return {};
  }
  const visitorKey = visitorLimitKey(requestHeaders);
  const visitorTag =
    visitorKey === null ? '-' : hmac(key, [VISITOR_TAG_PURPOSE, visitorKey]).slice(0, VISITOR_TAG_LENGTH);
  const issuedAt = String(Math.floor(now / 1000));
  const signature = hmac(key, [SIGNATURE_PURPOSE, issuedAt, visitorTag]);
  return { [RECAP_SUMMARY_CALLER_HEADER]: `v1.${issuedAt}.${visitorTag}.${signature}` };
}
