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
  /** The 429 ratio also needs this many 429s, so a handful in a quiet hour stays quiet. */
  minimumRateLimited: 10,
  /** 4xx at or over half of the hour: the app's requests are malformed or out of scope. */
  clientErrorRatio: 0.5,
  /** One ratio line per app per hour, one cap line per app per 15 minutes. */
  ratioAlertCooldownMs: 60 * 60_000,
  capAlertCooldownMs: 15 * 60_000,
  /**
   * Busy refusals: an error-level line when a route family refused this many in
   * one minute, or refused any in this many of the last 10 minutes; warn otherwise.
   */
  busyRefusalsPerMinute: 5,
  busyMinutesOutOfTen: 3,
} as const;

/**
 * Each authenticated app's per-minute counts for the last hour. Per process:
 * with several backend replicas, each judges the traffic it served.
 */
interface MinuteCounts {
  at: number;
  requests: number;
  clientErrors: number;
  serverErrors: number;
  rateLimited: number;
}
const appWindows = new Map<string, { clientId: string; surface: UsageBucket['surface']; minutes: MinuteCounts[] }>();
const lastCapAlertAt = new Map<string, number>();
const lastRatioAlertAt = new Map<string, number>();
/** When each route family refused anything, one entry per minute, for the last 10 minutes. */
const busyMinutes = new Map<string, number[]>();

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
  if (status >= 400 && status < 500) {
    bucket.clientErrors += 1;
  }
  if (status >= 500) {
    bucket.serverErrors += 1;
  }
  if (status === 429) {
    bucket.rateLimited += 1;
  }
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
  for (const [key, previous] of lastAlertAt) {
    if (now - previous >= cooldownMs) {
      lastAlertAt.delete(key);
    }
  }
  const key = lastAlertAt.has(appKey) || lastAlertAt.size < MAX_BUCKETS ? appKey : OVERFLOW;
  if (lastAlertAt.has(key)) {
    return false;
  }
  lastAlertAt.set(key, now);
  return true;
}

/** Adds this minute to the app's hour, for apps authentication named. */
function rememberMinute(bucket: UsageBucket, now: number): void {
  if (bucket.requests === 0 || bucket.clientId === '(unauthenticated)' || bucket.clientId === OVERFLOW) {
    return;
  }
  const appKey = `${bucket.surface}:${bucket.clientId}`;
  let window = appWindows.get(appKey);
  if (!window) {
    if (appWindows.size >= MAX_BUCKETS) {
      return;
    }
    window = { clientId: bucket.clientId, surface: bucket.surface, minutes: [] };
    appWindows.set(appKey, window);
  }
  window.minutes.push({
    at: now,
    requests: bucket.requests,
    clientErrors: bucket.clientErrors,
    serverErrors: bucket.serverErrors,
    rateLimited: bucket.rateLimited,
  });
}

/**
 * Judges each app's last hour: at least 20 requests, and over 5% server errors,
 * over 20% 429s with at least 10 of them, or at least half 4xx.
 */
function reportAppWindows(now: number): void {
  const {
    windowMs,
    minimumRequests,
    serverErrorRatio,
    rateLimitedRatio,
    minimumRateLimited,
    clientErrorRatio,
    ratioAlertCooldownMs,
  } = PARTNER_APP_ALERT_THRESHOLDS;
  for (const [appKey, window] of appWindows) {
    window.minutes = window.minutes.filter((minute) => minute.at > now - windowMs);
    if (window.minutes.length === 0) {
      appWindows.delete(appKey);
      continue;
    }
    const totals = window.minutes.reduce(
      (sum, minute) => ({
        requests: sum.requests + minute.requests,
        clientErrors: sum.clientErrors + minute.clientErrors,
        serverErrors: sum.serverErrors + minute.serverErrors,
        rateLimited: sum.rateLimited + minute.rateLimited,
      }),
      { requests: 0, clientErrors: 0, serverErrors: 0, rateLimited: 0 },
    );
    if (totals.requests < minimumRequests) {
      continue;
    }
    const overServerErrors = totals.serverErrors / totals.requests > serverErrorRatio;
    const overRateLimited =
      totals.rateLimited >= minimumRateLimited && totals.rateLimited / totals.requests > rateLimitedRatio;
    const overClientErrors = totals.clientErrors / totals.requests >= clientErrorRatio;
    if (!overServerErrors && !overRateLimited && !overClientErrors) {
      continue;
    }
    if (!alertDue(lastRatioAlertAt, appKey, now, ratioAlertCooldownMs)) {
      continue;
    }
    logger.error('[public-api-usage] app needs attention', {
      client_id: window.clientId,
      surface: window.surface,
      window_minutes: windowMs / 60_000,
      requests: totals.requests,
      client_errors: totals.clientErrors,
      server_errors: totals.serverErrors,
      rate_limited: totals.rateLimited,
      error: new Error('Partner app error or 429 ratio over the last hour exceeded its threshold'),
    });
  }
}

/**
 * One line per route family that refused anything since the last flush, with
 * counts only. Error level, so Sentry sees it, once the refusals are more than
 * a blip: 5 in the minute, or refusals in 3 of the last 10 minutes. Warn below.
 */
function reportBusyRefusals(now: number): void {
  const { busyRefusalsPerMinute, busyMinutesOutOfTen } = PARTNER_APP_ALERT_THRESHOLDS;
  for (const [family, minutes] of busyMinutes) {
    const recent = minutes.filter((at) => at > now - 10 * 60_000);
    if (recent.length === 0) {
      busyMinutes.delete(family);
    } else {
      busyMinutes.set(family, recent);
    }
  }
  for (const [family, counts] of takePartnerBusyRefusals()) {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    // A caller over its own metadata fetch limit, or over its app's share of
    // heavy reads or body slots, is the caller's doing; anyone could send five a
    // minute. It is counted and logged, never paged on.
    const ours = total - counts.metadata_rate_limited - counts.app_share;
    const minutes = ours > 0 ? [...(busyMinutes.get(family) ?? []), now] : (busyMinutes.get(family) ?? []);
    if (ours > 0) {
      busyMinutes.set(family, minutes);
    }
    const fields = { route_family: family, total, busy_minutes_of_last_10: minutes.length, ...counts };
    if (ours > 0 && (ours >= busyRefusalsPerMinute || minutes.length >= busyMinutesOutOfTen)) {
      logger.error('[public-api-usage] partner requests refused while busy', {
        ...fields,
        error: new Error(`Partner ${family} requests refused: database, admission queue or client metadata busy`),
      });
    } else {
      logger.warn('[public-api-usage] partner requests refused while busy', fields);
    }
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
  reportBusyRefusals(now);
}

/** Forgets every window and cooldown, so one test's traffic cannot reach the next. */
export function resetPublicApiUsageAlertsForTests(): void {
  appWindows.clear();
  busyMinutes.clear();
  lastCapAlertAt.clear();
  lastRatioAlertAt.clear();
}

export function startPublicApiUsageReporter(): void {
  if (reporter) {
    return;
  }
  reporter = setInterval(flushPublicApiUsage, FLUSH_INTERVAL_MS);
  reporter.unref();
}

export function stopPublicApiUsageReporter(): void {
  if (reporter) {
    clearInterval(reporter);
  }
  reporter = undefined;
  flushPublicApiUsage();
}
