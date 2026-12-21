import 'server-only';
import { isIPv6 } from 'node:net';
import { isCloudflareEdgeAddress, normalizeIpAddress } from '@boardsesh/consent/edge-country';
import { verifyOriginProof, type OriginProof } from '@boardsesh/consent/origin-proof-server';
import { CLOUDFLARE_ORIGIN_PROOF_HEADER } from './origin-proof-header';
import { webPasswordMode } from './password-command-client.server';

/** One bucket for edge requests with no usable visitor, whichever edge address carried them. */
const EDGE_WITHOUT_VISITOR_KEY = 'edge-without-visitor';

function dottedTailToHex(address: string): string {
  const tailStart = address.lastIndexOf(':') + 1;
  const tail = address.slice(tailStart);
  if (!tail.includes('.')) {
    return address;
  }
  const [first, second, third, fourth] = tail.split('.').map(Number);
  return `${address.slice(0, tailStart)}${((first << 8) | second).toString(16)}:${((third << 8) | fourth).toString(16)}`;
}

/** The eight groups of a valid IPv6 address, with `::` filled in. */
function ipv6Groups(address: string): number[] {
  const [leading = '', trailing] = dottedTailToHex(address).split('::');
  const leadingGroups = leading ? leading.split(':') : [];
  const trailingGroups = trailing ? trailing.split(':') : [];
  const elidedGroups = Array<string>(Math.max(0, 8 - leadingGroups.length - trailingGroups.length)).fill('0');
  return [...leadingGroups, ...elidedGroups, ...trailingGroups].map((group) => Number.parseInt(group, 16));
}

function clientBucket(address: string): string {
  if (!isIPv6(address)) {
    return address;
  }
  const groups = ipv6Groups(address);
  // Every spelling of an IPv4-mapped address is the same IPv4 client.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff].join('.');
  }
  // A customer holds a whole `/64`, so an address inside it must not buy a fresh bucket.
  const networkGroups = groups.slice(0, 4).map((group) => group.toString(16));
  return `${networkGroups.join(':')}::/64`;
}

export { CLOUDFLARE_ORIGIN_PROOF_HEADER };
/** The web env var holding the proof our zone's transform adds. At least 32 bytes, or it counts as unset. */
export const CLOUDFLARE_ORIGIN_PROOF_SECRET_ENV = 'CLOUDFLARE_ORIGIN_PROOF_SECRET';
/**
 * A second accepted value, so a rotation has no gap: set this to the new value,
 * change the Cloudflare rule, then move it to the primary and unset this. Same
 * 32-byte rule.
 */
export const CLOUDFLARE_ORIGIN_PROOF_NEXT_SECRET_ENV = 'CLOUDFLARE_ORIGIN_PROOF_SECRET_NEXT';
/** How often the log may say a Cloudflare request arrived without our zone's proof. */
const UNPROVEN_WARNING_INTERVAL_MS = 60_000;

let lastUnprovenWarningAt = Number.NEGATIVE_INFINITY;
let unprovenSinceLastWarning = 0;

/**
 * A request carrying Cloudflare headers without our zone's proof can also
 * arrive through another proxy. Only auth paths have the proof transform.
 * The owner's turn-on check is that this never appears for real sign-ins.
 */
function warnUnprovenEdgeRequest(): void {
  unprovenSinceLastWarning += 1;
  const now = Date.now();
  if (now - lastUnprovenWarningAt < UNPROVEN_WARNING_INTERVAL_MS) {
    return;
  }
  lastUnprovenWarningAt = now;
  console.warn(
    JSON.stringify({
      event: 'cloudflare_origin_proof_missing',
      unprovenSinceLastWarning,
    }),
  );
  unprovenSinceLastWarning = 0;
}

/**
 * Whether our zone added this request's proof. `unconfigured` while neither
 * secret is set to at least 32 bytes. Call once per helper call: an unproven
 * auth request with Cloudflare headers is counted toward the warning.
 */
function originProof(request: Request): OriginProof {
  const proof = verifyOriginProof(request.headers.get(CLOUDFLARE_ORIGIN_PROOF_HEADER) ?? undefined, [
    process.env[CLOUDFLARE_ORIGIN_PROOF_SECRET_ENV],
    process.env[CLOUDFLARE_ORIGIN_PROOF_NEXT_SECRET_ENV],
  ]);
  if (
    proof === 'unproven' &&
    (request.headers.has('cf-connecting-ip') || isCloudflareEdgeAddress(lastForwardedHop(request))) &&
    new URL(request.url).pathname.includes('/api/auth/')
  ) {
    warnUnprovenEdgeRequest();
  }
  return proof;
}

function lastForwardedHop(request: Request): string | undefined {
  return normalizeIpAddress(request.headers.get('x-forwarded-for')?.split(',').at(-1));
}

function reportedVisitor(request: Request): string | undefined {
  const address = normalizeIpAddress(request.headers.get('cf-connecting-ip') ?? undefined);
  // The command protocol accepts bare addresses only, without an IPv6 zone identifier.
  return address?.includes('%') ? undefined : address;
}

/**
 * Our zone overwrites the proof and supplies CF-Connecting-IP. Railway may
 * append another proxy after Cloudflare. A valid proof identifies the zone
 * independently of X-Forwarded-For. Never search earlier forwarded hops.
 *
 * With no configured secret, keep the legacy last-hop policy. With a
 * configured secret, unproven callers always get a fallback limit.
 */
function webLimitKey(request: Request, skipUnidentified: boolean, proof = originProof(request)): string | null {
  const lastHop = lastForwardedHop(request);
  if (proof === 'proven' || (proof === 'unconfigured' && isCloudflareEdgeAddress(lastHop))) {
    const visitor = reportedVisitor(request);
    if (visitor) {
      return clientBucket(visitor);
    }
    return proof === 'unconfigured' && skipUnidentified ? null : EDGE_WITHOUT_VISITOR_KEY;
  }
  if (proof === 'unconfigured' && skipUnidentified) {
    return null;
  }
  return lastHop ? clientBucket(lastHop) : 'unknown';
}

export function trustedClientRateLimitKey(request: Request): string {
  return webLimitKey(request, false) ?? 'unknown';
}

/** The legacy sign-in limit skips unidentified clients only before proof configuration. */
export function cloudflareVisitorRateLimitKey(request: Request): string | null {
  return webLimitKey(request, true);
}

/** Only send a full visitor address to the backend when the zone has vouched for it. */
export function cloudflareVouchedVisitorAddress(request: Request): string | null {
  return originProof(request) === 'proven' ? (reportedVisitor(request) ?? null) : null;
}

/** Only an address vouched for by our zone may consume the public backend
 * visitor's budget. Direct and unproven callers get separate per-hop limits. */
export function verificationDeliveryKey(request: Request): string {
  const visitor = cloudflareVouchedVisitorAddress(request);
  if (visitor) {
    return clientBucket(visitor);
  }
  const hop = lastForwardedHop(request);
  return hop ? `web:${clientBucket(hop)}` : 'web:unknown';
}

// A rollout check on ordinary session reads. Retain at most one bucket in
// memory per worker for ten minutes. Never log an address or an identifier.
let firstBucket: string | undefined;
let observedPair = false;

export function observeSessionVisitor(request: Request): void {
  const visitor = cloudflareVouchedVisitorAddress(request);
  if (!visitor || observedPair) {
    return;
  }
  const bucket = clientBucket(visitor);
  if (firstBucket === undefined) {
    firstBucket = bucket;
    setTimeout(() => {
      firstBucket = undefined;
      observedPair = false;
    }, 10 * 60_000).unref();
  } else if (bucket !== firstBucket) {
    observedPair = true;
    firstBucket = undefined;
    console.info(JSON.stringify({ event: 'auth_distinct_visitor_buckets', count: 2 }));
  }
}

/** Registration, verification and recovery share the proven client key in both modes.
 * Only fall back to the legacy route input before origin proof is configured. */
export function stagedPasswordClientKey(request: Request): string | null {
  const proof = originProof(request);
  if (proof !== 'unconfigured') {
    return webLimitKey(request, false, proof);
  }
  try {
    return webPasswordMode() === 'backend-staging' ? webLimitKey(request, false, proof) : null;
  } catch {
    return null;
  }
}
