// Signed claim tokens for comp entries (docs/product/gym-comps.md, "Claiming an
// entry"). A host or judge mints one for an entrant they typed in without an
// account; the app shows it as a QR code, and the climber who scans it links
// that entry to their account with `claimCompEntry`.
//
// The envelope is the integration OAuth one (integrations/state.ts): base64url
// JSON payload + '.' + base64url HMAC-SHA256, a constant-time compare, iat/exp
// checks with a lifetime cap, and a random nonce. The key is HKDF-derived from
// NEXTAUTH_SECRET with its own info string, so a claim token is never valid as
// any other token and no second secret is deployed. The token is not single-use:
// a claim links an entry at most once, which makes a replay harmless.

import crypto from 'crypto';
import { logger } from '../../utils/logger';

const HKDF_INFO = 'boardsesh-comp-entry-claim-v1';
const TOKEN_PURPOSE = 'comp-entry-claim';

/** Long enough to hand a phone across the desk and scan; short enough that a photo of the QR goes stale. */
export const COMP_ENTRY_CLAIM_LIFETIME_SECONDS = 15 * 60;

const CLOCK_SKEW_TOLERANCE_SECONDS = 5;

let cachedSigningKey: { secret: string; key: Buffer } | null = null;

function getSigningKey(): Buffer | null {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) {
    return null;
  }
  if (cachedSigningKey && cachedSigningKey.secret === secret) {
    return cachedSigningKey.key;
  }
  const derived = Buffer.from(crypto.hkdfSync('sha256', secret, '', HKDF_INFO, 32));
  cachedSigningKey = { secret, key: derived };
  return derived;
}

type ClaimPayload = {
  purpose: typeof TOKEN_PURPOSE;
  entrantUuid: string;
  nonce: string;
  iat: number;
  exp: number;
};

export type SignedCompEntryClaim = { token: string; expiresAt: Date };

function signatureOf(signingKey: Buffer, encodedPayload: string): string {
  return crypto.createHmac('sha256', signingKey).update(encodedPayload).digest('base64url');
}

/** A token for one entrant, or null when NEXTAUTH_SECRET is not configured. */
export function signCompEntryClaim(entrantUuid: string, now: Date = new Date()): SignedCompEntryClaim | null {
  const signingKey = getSigningKey();
  if (!signingKey) {
    return null;
  }
  const issuedAt = Math.floor(now.getTime() / 1000);
  const payload: ClaimPayload = {
    purpose: TOKEN_PURPOSE,
    entrantUuid,
    nonce: crypto.randomBytes(16).toString('base64url'),
    iat: issuedAt,
    exp: issuedAt + COMP_ENTRY_CLAIM_LIFETIME_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return {
    token: `${encodedPayload}.${signatureOf(signingKey, encodedPayload)}`,
    expiresAt: new Date(payload.exp * 1000),
  };
}

function signaturesMatch(signature: string, expected: string): boolean {
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  // Same length for both, so the compare never short-circuits on length.
  const length = Math.max(given.length, wanted.length);
  const paddedGiven = Buffer.alloc(length);
  const paddedWanted = Buffer.alloc(length);
  given.copy(paddedGiven);
  wanted.copy(paddedWanted);
  return crypto.timingSafeEqual(paddedGiven, paddedWanted) && given.length === wanted.length;
}

function parsePayload(encodedPayload: string): Partial<ClaimPayload> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Partial<ClaimPayload>) : null;
  } catch {
    return null;
  }
}

/** The entrant a token names, or null when it is forged, tampered with, expired or not a claim token. */
export function verifyCompEntryClaim(token: string, now: Date = new Date()): { entrantUuid: string } | null {
  const signingKey = getSigningKey();
  if (!signingKey) {
    logger.warn('[CompEntryClaim] NEXTAUTH_SECRET not configured');
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  const [encodedPayload, signature] = parts;
  if (!signaturesMatch(signature, signatureOf(signingKey, encodedPayload))) {
    return null;
  }
  const payload = parsePayload(encodedPayload);
  if (!payload || payload.purpose !== TOKEN_PURPOSE) {
    return null;
  }
  const { entrantUuid, nonce, iat, exp } = payload;
  if (typeof entrantUuid !== 'string' || !entrantUuid || typeof nonce !== 'string' || !nonce) {
    return null;
  }
  if (typeof iat !== 'number' || typeof exp !== 'number') {
    return null;
  }
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (exp < nowSeconds - CLOCK_SKEW_TOLERANCE_SECONDS || iat > nowSeconds + CLOCK_SKEW_TOLERANCE_SECONDS) {
    return null;
  }
  // A payload claiming a longer life than the contract allows was not signed by us.
  if (exp - iat > COMP_ENTRY_CLAIM_LIFETIME_SECONDS + CLOCK_SKEW_TOLERANCE_SECONDS) {
    return null;
  }
  return { entrantUuid };
}
