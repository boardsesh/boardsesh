/**
 * The partner webhook delivery rules as pure functions and numbers, so the
 * worker, the console limits and the tests read one source. The developer
 * contract is docs/integrations/partner-api.md section 5; the reasoning is in
 * docs/integrations/integration-platform.md, "Webhooks".
 *
 * Every limit here is per app unless it says developer. A developer can own
 * ten apps, so each per-app limit is paired with a developer-wide one where
 * ten copies of it would still be too much.
 */

/** A 2xx slower than this is delivered, but counts against the app like a failure would. */
export const WEBHOOK_SLOW_MS = 2_000;
/** Ten attempts in all: the first and nine retries. */
export const WEBHOOK_MAX_ATTEMPTS = 10;
/** A delivery not delivered within three days of its event is settled `expired`. */
export const WEBHOOK_MAX_AGE_MS = 72 * 60 * 60 * 1000;

/** Retry n waits 120 × 2^(n−1) × (1 + jitter) seconds, at most 32,000: about 17–26 hours for nine. */
const RETRY_BASE_SECONDS = 120;
const RETRY_MAX_SECONDS = 32_000;
/** The longest `Retry-After` we honour. A longer one waits this long, then tries again. */
export const RETRY_AFTER_CAP_SECONDS = 3_600;

/** Slow or failed attempts in a row (net of fast successes) that pause an app's deliveries. */
export const PAUSE_STRIKES = 5;
const PAUSE_BASE_SECONDS = 60;
const PAUSE_MAX_SECONDS = 3_600;

/**
 * Each app's delivery time budget: a bucket of 60 s of worker time that
 * refills at 30 s a minute. Every attempt costs its own duration (at least
 * 100 ms). An app answering in 200 ms can take about 150 deliveries a minute
 * for as long as it likes; one answering in 4.9 s about 6.
 */
export const BUDGET_CAPACITY_MS = 60_000;
const BUDGET_REFILL_MS_PER_SECOND = 500;
export const MIN_ATTEMPT_CHARGE_MS = 100;

/** How long one claimed attempt holds its app. Longer than the 5 s transport deadline plus the two writes around it. */
export const DELIVERY_LEASE_MS = 15_000;
/** Attempts in flight at once across all of one developer's apps. Each app has at most one. */
export const DEVELOPER_CONCURRENCY = 2;
/** Pending or retrying deliveries one app may hold. Newer events wait in the outbox. */
export const OPEN_DELIVERIES_PER_APP = 50;

/** Test and verification deliveries: one attempt each, on their own worker, bounded per hour. */
export const TEST_DELIVERIES_PER_APP_PER_HOUR = 10;
export const TEST_DELIVERIES_PER_DEVELOPER_PER_HOUR = 30;

/** The automatic switch-off (`disableFailingPartnerWebhooks`). */
export const DISABLE_STREAK_MS = 72 * 60 * 60 * 1000;
export const DISABLE_RECENT_FAILURE_MS = 24 * 60 * 60 * 1000;
export const DISABLE_MIN_FAILED_DELIVERIES = 3;

export type WebhookResponseAction = 'delivered' | 'disable' | 'retry' | 'failed';

export function webhookResponseAction(status: number): WebhookResponseAction {
  if (status >= 200 && status < 300) return 'delivered';
  if (status === 410) return 'disable';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  return 'failed';
}

export type AttemptOutcome =
  | { kind: 'response'; status: number; retryAfterSeconds: number | null; elapsedMs: number }
  | { kind: 'transport_error'; elapsedMs: number }
  | { kind: 'unsafe_destination'; elapsedMs: number };

export type AttemptVerdict = {
  action: WebhookResponseAction;
  /** A 2xx inside `WEBHOOK_SLOW_MS`: ends a failure streak and removes a strike. */
  success: boolean;
  /** Anything but a 2xx. Starts or extends the failure streak behind the switch-off. */
  failure: boolean;
  /** Slow, timed out, or asked to slow down (408, 429, 5xx): adds a strike. */
  strike: boolean;
  /** Seconds the receiver asked the whole app to wait (429 or 503 with `Retry-After`), capped. */
  pauseSeconds: number | null;
};

export function judgeAttempt(outcome: AttemptOutcome): AttemptVerdict {
  const slow = outcome.elapsedMs > WEBHOOK_SLOW_MS;
  if (outcome.kind === 'unsafe_destination')
    return { action: 'failed', success: false, failure: true, strike: slow, pauseSeconds: null };
  if (outcome.kind === 'transport_error')
    return { action: 'retry', success: false, failure: true, strike: true, pauseSeconds: null };
  const action = webhookResponseAction(outcome.status);
  const requestedPauseSeconds =
    (outcome.status === 429 || outcome.status === 503) && outcome.retryAfterSeconds !== null
      ? Math.min(RETRY_AFTER_CAP_SECONDS, outcome.retryAfterSeconds)
      : null;
  return {
    action,
    success: action === 'delivered' && !slow,
    failure: action !== 'delivered',
    strike: slow || action === 'retry',
    pauseSeconds: requestedPauseSeconds !== null && requestedPauseSeconds > 0 ? requestedPauseSeconds : null,
  };
}

/** The wait before retry number `attempts` (1-based), in seconds. pg-boss's own formula, kept so the published schedule holds. */
export function retryDelaySeconds(attempts: number, random: number): number {
  const exponent = Math.max(0, Math.min(16, attempts - 1));
  return Math.min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** exponent * (1 + random));
}

export type PauseState = { strikes: number; pauseLevel: number; pausedUntil: Date | null };

/**
 * Strikes go up by one for a slow or failing attempt and down by one for a fast
 * success, so an endpoint that is slow four times in five still reaches the
 * limit. At `PAUSE_STRIKES` the app pauses for 1, 2, 4 … 60 minutes; the next
 * attempt after a pause is a probe, and one more strike pauses again at the
 * next level. The level drops back to zero only once strikes do.
 */
export function nextPauseState(state: PauseState, verdict: AttemptVerdict, nowMs: number): PauseState {
  let strikes = state.strikes;
  let pauseLevel = state.pauseLevel;
  if (verdict.strike) strikes = Math.min(PAUSE_STRIKES, strikes + 1);
  else if (verdict.success) strikes = Math.max(0, strikes - 1);
  if (strikes === 0) pauseLevel = 0;
  let pausedUntilMs = state.pausedUntil && state.pausedUntil.getTime() > nowMs ? state.pausedUntil.getTime() : 0;
  if (verdict.strike && strikes >= PAUSE_STRIKES) {
    const seconds = Math.min(PAUSE_MAX_SECONDS, PAUSE_BASE_SECONDS * 2 ** pauseLevel);
    pausedUntilMs = Math.max(pausedUntilMs, nowMs + seconds * 1000);
    pauseLevel = Math.min(16, pauseLevel + 1);
  }
  if (verdict.pauseSeconds !== null) pausedUntilMs = Math.max(pausedUntilMs, nowMs + verdict.pauseSeconds * 1000);
  return { strikes, pauseLevel, pausedUntil: pausedUntilMs > 0 ? new Date(pausedUntilMs) : null };
}

/** The bucket's content now, from what it held at `budgetAt`. */
export function availableBudgetMs(budgetMs: number, budgetAt: Date, nowMs: number): number {
  const refill = (Math.max(0, nowMs - budgetAt.getTime()) * BUDGET_REFILL_MS_PER_SECOND) / 1000;
  return Math.min(BUDGET_CAPACITY_MS, budgetMs + refill);
}

/** Milliseconds until an overdrawn bucket is above zero again. */
export function budgetWaitMs(availableMs: number): number {
  return availableMs > 0 ? 0 : Math.ceil(((1 - availableMs) * 1000) / BUDGET_REFILL_MS_PER_SECOND);
}

/** Spreads wake-ups for one app over up to a tenth of the wait (1 s to 60 s), so they do not all land at once. */
export function withJitter(waitMs: number, random: number): number {
  const spread = Math.min(60_000, Math.max(1_000, waitMs / 10));
  return Math.max(0, waitMs) + Math.floor(random * spread);
}
