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
import { logger } from '../../utils/logger';

/**
 * `PARTNER_WEBHOOK_FAIRNESS_MODE`: whether the per-app slot, the developer's
 * two slots, the delivery-time budget and the pause refuse anything.
 * - `off`: none of them run (the behaviour before they existed).
 * - `observe` (default): they are computed and stored, and what they would
 *   have refused is logged, but nothing waits.
 * - `enforce`: they refuse and the delivery waits without spending an attempt.
 * The transport deadline, test and verification rules, verification itself
 * and the switch-off rule do not depend on this switch.
 */
export type WebhookFairnessMode = 'off' | 'observe' | 'enforce';
const FAIRNESS_MODES: readonly WebhookFairnessMode[] = ['off', 'observe', 'enforce'];
let warnedFairnessMode: string | undefined;

export function readWebhookFairnessMode(): WebhookFairnessMode {
  const raw = (process.env.PARTNER_WEBHOOK_FAIRNESS_MODE ?? '').trim().toLowerCase();
  if (!raw) {
    return 'observe';
  }
  const mode = FAIRNESS_MODES.find((candidate) => candidate === raw);
  if (mode) {
    return mode;
  }
  if (warnedFairnessMode !== raw) {
    warnedFairnessMode = raw;
    logger.warn('[PartnerWebhooks] Unknown PARTNER_WEBHOOK_FAIRNESS_MODE; using observe');
  }
  return 'observe';
}

/** A 2xx slower than this is delivered, but adds a pause strike. The deadline is 5 s. */
export const WEBHOOK_SLOW_MS = 4_000;
/** Ten attempts in all: the first and nine retries. */
export const WEBHOOK_MAX_ATTEMPTS = 10;
/**
 * A `logbook.changed` or `workout.completed` event is dropped once its event is
 * this old, whether it is still waiting in the outbox or retrying.
 * `connection.revoked` never ages out: it is the one event that tells an app
 * to delete stored data, so it keeps its attempts however long it waits.
 */
export const WEBHOOK_MAX_AGE_MS = 72 * 60 * 60 * 1000;
export const EXPIRING_WEBHOOK_EVENTS = ['logbook.changed', 'workout.completed'] as const;
export function webhookEventExpires(event: string): boolean {
  return (EXPIRING_WEBHOOK_EVENTS as readonly string[]).includes(event);
}

/** Retry n waits 120 × 2^(n−1) × (1 + jitter) seconds, at most 32,000: about 17–26 hours for nine. */
const RETRY_BASE_SECONDS = 120;
const RETRY_MAX_SECONDS = 32_000;
/** The longest `Retry-After` we honour. A longer one waits this long, then tries again. */
export const RETRY_AFTER_CAP_SECONDS = 3_600;

/** Strikes (net of successes, less one per quiet 10 minutes) that pause an app's deliveries. */
export const PAUSE_STRIKES = 5;
const STRIKE_FORGIVEN_AFTER_MS = 10 * 60 * 1000;
const PAUSE_BASE_SECONDS = 60;
const PAUSE_MAX_SECONDS = 3_600;

/**
 * Each app's delivery time budget: a bucket of 60 s of worker time that
 * refills at 30 s a minute. Every attempt costs its own duration (at least
 * 100 ms). An app answering in 4.9 s can take about 6 deliveries a minute;
 * one answering in 200 ms is held by the relay's share long before the
 * budget, at roughly 50 new deliveries a minute.
 */
export const BUDGET_CAPACITY_MS = 60_000;
const BUDGET_REFILL_MS_PER_SECOND = 500;
export const MIN_ATTEMPT_CHARGE_MS = 100;

/** How long one claimed attempt holds its app. Longer than the 5 s transport deadline plus the two writes around it. */
export const DELIVERY_LEASE_MS = 15_000;
/** Attempts in flight at once across all of one developer's apps. Each app has at most one. */
export const DEVELOPER_CONCURRENCY = 2;
/**
 * Pending or retrying real deliveries one app may hold. Newer events wait in
 * the outbox. The relay runs once a minute, so this also caps an app at about
 * 50 new deliveries a minute.
 */
export const OPEN_DELIVERIES_PER_APP = 50;

/** Test and verification deliveries: one attempt each, on their own workers, bounded per hour. */
export const TEST_DELIVERIES_PER_APP_PER_HOUR = 10;
export const TEST_DELIVERIES_PER_DEVELOPER_PER_HOUR = 30;

/**
 * The automatic switch-off: the failures of one streak (no 2xx in between)
 * span at least this long.
 */
export const DISABLE_FAILURE_SPAN_MS = 72 * 60 * 60 * 1000;

/** A refused claim waits at least 5 s, doubling per refusal of the same delivery up to 5 minutes. */
const DEFERRAL_BASE_MS = 5_000;
const DEFERRAL_MAX_MS = 5 * 60 * 1000;
export function deferralWaitMs(deferrals: number): number {
  return Math.min(DEFERRAL_MAX_MS, DEFERRAL_BASE_MS * 2 ** Math.max(0, Math.min(16, deferrals)));
}

export type WebhookResponseAction = 'delivered' | 'disable' | 'retry' | 'failed';

export function webhookResponseAction(status: number): WebhookResponseAction {
  if (status >= 200 && status < 300) {
    return 'delivered';
  }
  if (status === 410) {
    return 'disable';
  }
  if (status === 408 || status === 429 || status >= 500) {
    return 'retry';
  }
  return 'failed';
}

export type AttemptOutcome =
  | { kind: 'response'; status: number; retryAfterSeconds: number | null; elapsedMs: number }
  | { kind: 'transport_error'; elapsedMs: number }
  | { kind: 'unsafe_destination'; elapsedMs: number };

export type AttemptVerdict = {
  action: WebhookResponseAction;
  /** Any 2xx. Ends a failure streak. */
  delivered: boolean;
  /** A 2xx within `WEBHOOK_SLOW_MS`: removes a strike. */
  success: boolean;
  /** Anything but a 2xx. Starts or extends the failure streak behind the switch-off. */
  failure: boolean;
  /** Slow, timed out, or asked to slow down (408, 429, 5xx): adds a strike. */
  strike: boolean;
  /** A failure strike (not a slow 2xx): only these raise the pause level. */
  escalates: boolean;
  /** Seconds the receiver asked the whole app to wait (429 or 503 with `Retry-After`), capped. */
  pauseSeconds: number | null;
};

export function judgeAttempt(outcome: AttemptOutcome): AttemptVerdict {
  const slow = outcome.elapsedMs > WEBHOOK_SLOW_MS;
  if (outcome.kind === 'unsafe_destination') {
    return {
      action: 'failed',
      delivered: false,
      success: false,
      failure: true,
      strike: slow,
      escalates: slow,
      pauseSeconds: null,
    };
  }
  if (outcome.kind === 'transport_error') {
    return {
      action: 'retry',
      delivered: false,
      success: false,
      failure: true,
      strike: true,
      escalates: true,
      pauseSeconds: null,
    };
  }
  const action = webhookResponseAction(outcome.status);
  const delivered = action === 'delivered';
  const requestedPauseSeconds =
    (outcome.status === 429 || outcome.status === 503) && outcome.retryAfterSeconds !== null
      ? Math.min(RETRY_AFTER_CAP_SECONDS, outcome.retryAfterSeconds)
      : null;
  const strike = slow || action === 'retry';
  return {
    action,
    delivered,
    success: delivered && !slow,
    failure: !delivered,
    strike,
    escalates: strike && !delivered,
    pauseSeconds: requestedPauseSeconds !== null && requestedPauseSeconds > 0 ? requestedPauseSeconds : null,
  };
}

/** The wait before retry number `attempts` (1-based), in seconds. pg-boss's own formula, kept so the published schedule holds. */
export function retryDelaySeconds(attempts: number, random: number): number {
  const exponent = Math.max(0, Math.min(16, attempts - 1));
  return Math.min(RETRY_MAX_SECONDS, RETRY_BASE_SECONDS * 2 ** exponent * (1 + random));
}

export type PauseState = {
  strikes: number;
  pauseLevel: number;
  pausedUntil: Date | null;
  /**
   * Where quiet-time forgiveness counts from: the last strike, moved forward
   * 10 minutes for each strike already forgiven, so no quiet spell is credited
   * twice.
   */
  strikesCountedAt: Date | null;
};

/** Forgive one strike per whole quiet 10 minutes since `strikesCountedAt`, and move the anchor past the time credited. */
function forgiveQuietTime(
  state: Pick<PauseState, 'strikes' | 'strikesCountedAt'>,
  nowMs: number,
): Pick<PauseState, 'strikes' | 'strikesCountedAt'> {
  if (!state.strikesCountedAt || state.strikes === 0) {
    return state;
  }
  const anchorMs = state.strikesCountedAt.getTime();
  const quietSpells = Math.floor(Math.max(0, nowMs - anchorMs) / STRIKE_FORGIVEN_AFTER_MS);
  const forgiven = Math.min(state.strikes, quietSpells);
  return {
    strikes: state.strikes - forgiven,
    strikesCountedAt: new Date(anchorMs + forgiven * STRIKE_FORGIVEN_AFTER_MS),
  };
}

/** Strikes left after forgiving one per quiet 10 minutes not yet credited. */
export function currentStrikes(state: Pick<PauseState, 'strikes' | 'strikesCountedAt'>, nowMs: number): number {
  return forgiveQuietTime(state, nowMs).strikes;
}

/**
 * Strikes go up by one for a slow or failing attempt and down by one for a fast
 * success, and one is forgiven for every 10 minutes without a strike. Other
 * answers (a fast 4xx) leave them alone. At `PAUSE_STRIKES` the app pauses for
 * 1, 2, 4 … 60 minutes; the next attempt after a pause is a probe. A failing
 * probe pauses again at the next level; a slow 2xx pauses again at the same
 * level, so a receiver that is only slow (a cold start, say) never escalates.
 * The level drops back to zero once strikes do.
 */
export function nextPauseState(state: PauseState, verdict: AttemptVerdict, nowMs: number): PauseState {
  const credited = forgiveQuietTime(state, nowMs);
  let strikes = credited.strikes;
  let strikesCountedAt = credited.strikesCountedAt;
  let pauseLevel = state.pauseLevel;
  if (verdict.strike) {
    strikes = Math.min(PAUSE_STRIKES, strikes + 1);
    strikesCountedAt = new Date(nowMs);
  } else if (verdict.success) {
    strikes = Math.max(0, strikes - 1);
  }
  if (strikes === 0) {
    pauseLevel = 0;
  }
  let pausedUntilMs = state.pausedUntil && state.pausedUntil.getTime() > nowMs ? state.pausedUntil.getTime() : 0;
  if (verdict.strike && strikes >= PAUSE_STRIKES) {
    const seconds = Math.min(PAUSE_MAX_SECONDS, PAUSE_BASE_SECONDS * 2 ** pauseLevel);
    pausedUntilMs = Math.max(pausedUntilMs, nowMs + seconds * 1000);
    if (verdict.escalates) {
      pauseLevel = Math.min(16, pauseLevel + 1);
    }
  }
  if (verdict.pauseSeconds !== null) {
    pausedUntilMs = Math.max(pausedUntilMs, nowMs + verdict.pauseSeconds * 1000);
  }
  return { strikes, pauseLevel, pausedUntil: pausedUntilMs > 0 ? new Date(pausedUntilMs) : null, strikesCountedAt };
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
