import { logger } from '../utils/logger';
import { takePartnerBusyRefusals } from './partner-busy-refusals';

const FLUSH_INTERVAL_MS = 60_000;
const MAX_BUCKETS = 1000;
const OVERFLOW = '(overflow)';
// Fixed, bounded histogram: latency tracking never retains individual requests.
const LATENCY_BOUNDS_MS = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000];

interface UsageBucket {
  clientId: string;
  surface: 'api' | 'oauth' | 'mcp';
  requests: number;
  clientErrors: number;
  serverErrors: number;
  rateLimited: number;
  connectionCapRefusals: number;
  pendingAuthAddressRefusals: number;
  latency: number[];
}

let buckets = new Map<string, UsageBucket>();
let reporter: ReturnType<typeof setInterval> | undefined;

/**
 * Partner alerts (docs/integrations/integration-platform.md "Partner alerts").
 * Error-level lines carry an `Error`, so the Sentry transport forwards them.
 */
export const PARTNER_APP_ALERT_THRESHOLDS = {
  /** The error and 429 ratios are judged over this window, so an app sending one request a minute still counts. */
  windowMs: 60 * 60_000,
  minimumRequests: 20,
  /** Alerts when the ratio is over these. */
  serverErrorRatio: 0.05,
  rateLimitedRatio: 0.2,
  /** One ratio line per app per hour, one cap line per app per 15 minutes. */
  ratioAlertCooldownMs: 60 * 60_000,
  capAlertCooldownMs: 15 * 60_000,
} as const;

/** Each authenticated app's per-minute counts for the last hour. */
interface MinuteCounts {
  at: number;
  requests: number;
  serverErrors: number;
  rateLimited: number;
}
const appWindows = new Map<string, { clientId: string; surface: UsageBucket['surface']; minutes: MinuteCounts[] }>();
const lastCapAlertAt = new Map<string, number>();
const lastRatioAlertAt = new Map<string, number>();

function bucketFor(clientId: string | undefined, surface: UsageBucket['surface']): UsageBucket {
  const identity = clientId ?? '(unauthenticated)';
  const candidateKey = `${surface}:${identity}`;
  // Preserve one fixed anonymous MCP bucket even when dynamic app cardinality
  // is full, so pre-auth admission counters never acquire another attribution.
  const reservedAnonymousMcp = clientId === undefined && surface === 'mcp';
  const key =
    buckets.has(candidateKey) || buckets.size < MAX_BUCKETS || reservedAnonymousMcp
      ? candidateKey
      : `${surface}:${OVERFLOW}`;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = {
      clientId: key === candidateKey ? identity : OVERFLOW,
      surface,
      requests: 0,
      clientErrors: 0,
      serverErrors: 0,
      rateLimited: 0,
      connectionCapRefusals: 0,
      pendingAuthAddressRefusals: 0,
      latency: Array.from({ length: LATENCY_BOUNDS_MS.length }, () => 0),
    };
    buckets.set(key, bucket);
  }
  return bucket;
}

/** Only pass a client id established by authentication, never a request field. */
export function recordPublicApiRequest(
  clientId: string | undefined,
  surface: UsageBucket['surface'],
  status: number,
  durationMs: number,
): void {
  const bucket = bucketFor(clientId, surface);
  bucket.requests += 1;
  if (status >= 400 && status < 500) bucket.clientErrors += 1;
  if (status >= 500) bucket.serverErrors += 1;
  if (status === 429) bucket.rateLimited += 1;
  const boundary = LATENCY_BOUNDS_MS.findIndex((upperBound) => durationMs <= upperBound);
  bucket.latency[boundary === -1 ? LATENCY_BOUNDS_MS.length - 1 : boundary] += 1;
}

/** Called only after the connection and app policy have been locked. */
export function recordPartnerConnectionCapRefusal(clientId: string): void {
  bucketFor(clientId, 'oauth').connectionCapRefusals += 1;
}

/** No actor is established yet; never label these refusals with request identities. */
export function recordGymMcpPendingAuthAddressRefusal(): void {
  bucketFor(undefined, 'mcp').pendingAuthAddressRefusals += 1;
}

function capAlertDue(appKey: string, now: number): boolean {
  return alertDue(lastCapAlertAt, appKey, now, PARTNER_APP_ALERT_THRESHOLDS.capAlertCooldownMs);
}

/** Whether `key` may alert now; records it when so. The map never holds more than MAX_BUCKETS keys. */
function alertDue(lastAlertAt: Map<string, number>, appKey: string, now: number, cooldownMs: number): boolean {
  for (const [key, previous] of lastAlertAt) if (now - previous >= cooldownMs) lastAlertAt.delete(key);
  const key = lastAlertAt.has(appKey) || lastAlertAt.size < MAX_BUCKETS ? appKey : OVERFLOW;
  if (lastAlertAt.has(key)) return false;
  lastAlertAt.set(key, now);
  return true;
}

/** Adds this minute to the app's hour, for apps authentication named. */
function rememberMinute(bucket: UsageBucket, now: number): void {
  if (bucket.requests === 0 || bucket.clientId === '(unauthenticated)' || bucket.clientId === OVERFLOW) return;
  const appKey = `${bucket.surface}:${bucket.clientId}`;
  let window = appWindows.get(appKey);
  if (!window) {
    if (appWindows.size >= MAX_BUCKETS) return;
    window = { clientId: bucket.clientId, surface: bucket.surface, minutes: [] };
    appWindows.set(appKey, window);
  }
  window.minutes.push({
    at: now,
    requests: bucket.requests,
    serverErrors: bucket.serverErrors,
    rateLimited: bucket.rateLimited,
  });
}

/** Judges each app's last hour: at least 20 requests, and over 5% server errors or over 20% 429s. */
function reportAppWindows(now: number): void {
  const { windowMs, minimumRequests, serverErrorRatio, rateLimitedRatio, ratioAlertCooldownMs } =
    PARTNER_APP_ALERT_THRESHOLDS;
  for (const [appKey, window] of appWindows) {
    window.minutes = window.minutes.filter((minute) => minute.at > now - windowMs);
    if (window.minutes.length === 0) {
      appWindows.delete(appKey);
      continue;
    }
    const totals = window.minutes.reduce(
      (sum, minute) => ({
        requests: sum.requests + minute.requests,
        serverErrors: sum.serverErrors + minute.serverErrors,
        rateLimited: sum.rateLimited + minute.rateLimited,
      }),
      { requests: 0, serverErrors: 0, rateLimited: 0 },
    );
    if (totals.requests < minimumRequests) continue;
    const serverErrorShare = totals.serverErrors / totals.requests;
    const rateLimitedShare = totals.rateLimited / totals.requests;
    if (serverErrorShare <= serverErrorRatio && rateLimitedShare <= rateLimitedRatio) continue;
    if (!alertDue(lastRatioAlertAt, appKey, now, ratioAlertCooldownMs)) continue;
    logger.error('[public-api-usage] app needs attention', {
      client_id: window.clientId,
      surface: window.surface,
      window_minutes: windowMs / 60_000,
      requests: totals.requests,
      server_errors: totals.serverErrors,
      rate_limited: totals.rateLimited,
      error: new Error('Partner app error or 429 ratio over the last hour exceeded its threshold'),
    });
  }
}

/** One line per route family that refused anything since the last flush. Counts only. */
function reportBusyRefusals(): void {
  for (const [family, counts] of takePartnerBusyRefusals()) {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    logger.error('[public-api-usage] partner requests refused while busy', {
      route_family: family,
      total,
      ...counts,
      error: new Error(`Partner ${family} requests refused: database or admission queue busy`),
    });
  }
}

export function flushPublicApiUsage(): void {
  const completed = buckets;
  buckets = new Map();
  const now = Date.now();
  for (const bucket of completed.values()) {
    let observed = 0;
    const percentileIndex = bucket.latency.findIndex((count) => {
      observed += count;
      return observed >= Math.ceil(bucket.requests * 0.95);
    });
    const summary = {
      client_id: bucket.clientId,
      surface: bucket.surface,
      requests: bucket.requests,
      client_errors: bucket.clientErrors,
      server_errors: bucket.serverErrors,
      rate_limited: bucket.rateLimited,
      connection_cap_refusals: bucket.connectionCapRefusals,
      pending_auth_address_refusals: bucket.pendingAuthAddressRefusals,
      p95_ms: bucket.requests === 0 ? 0 : LATENCY_BOUNDS_MS[Math.max(0, percentileIndex)],
    };
    logger.info('[public-api-usage] per-minute summary', summary);
    rememberMinute(bucket, now);
    if (bucket.connectionCapRefusals > 0 && capAlertDue(`${bucket.surface}:${bucket.clientId}`, now)) {
      logger.error('[public-api-usage] app needs attention', {
        ...summary,
        error: new Error('Partner app reached its connection cap'),
      });
    }
  }
  reportAppWindows(now);
  reportBusyRefusals();
}

/** Forgets every window and cooldown, so one test's traffic cannot reach the next. */
export function resetPublicApiUsageAlertsForTests(): void {
  appWindows.clear();
  lastCapAlertAt.clear();
  lastRatioAlertAt.clear();
}

export function startPublicApiUsageReporter(): void {
  if (reporter) return;
  reporter = setInterval(flushPublicApiUsage, FLUSH_INTERVAL_MS);
  reporter.unref();
}

export function stopPublicApiUsageReporter(): void {
  if (reporter) clearInterval(reporter);
  reporter = undefined;
  flushPublicApiUsage();
}
