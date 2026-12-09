import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  availableBudgetMs,
  budgetWaitMs,
  currentStrikes,
  deferralWaitMs,
  judgeAttempt,
  nextPauseState,
  PAUSE_STRIKES,
  readWebhookFairnessMode,
  retryDelaySeconds,
  webhookEventExpires,
  withJitter,
  type PauseState,
} from '../policy';

const closed: PauseState = { strikes: 0, pauseLevel: 0, pausedUntil: null, strikesCountedAt: null };
const response = (status: number, elapsedMs = 150, retryAfterSeconds: number | null = null) =>
  judgeAttempt({ kind: 'response', status, retryAfterSeconds, elapsedMs });
const MINUTE = 60_000;

describe('partner webhook delivery policy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('keeps the published retry schedule: about 2 minutes doubling to a 32,000 s cap', () => {
    expect(retryDelaySeconds(1, 0)).toBe(120);
    expect(retryDelaySeconds(1, 1)).toBe(240);
    expect(retryDelaySeconds(2, 0)).toBe(240);
    expect(retryDelaySeconds(9, 0)).toBe(30_720);
    expect(retryDelaySeconds(9, 1)).toBe(32_000);
    const total = (random: number) =>
      Array.from({ length: 9 }, (_, index) => retryDelaySeconds(index + 1, random)).reduce((sum, wait) => sum + wait);
    expect(total(0) / 3600).toBeCloseTo(17, 0);
    expect(total(1) / 3600).toBeLessThan(26);
  });

  it('counts any 2xx as delivered and only one slower than 4 s as a strike', () => {
    expect(response(204)).toMatchObject({ action: 'delivered', delivered: true, success: true, strike: false });
    expect(response(200, 3_500)).toMatchObject({ delivered: true, success: true, strike: false });
    expect(response(200, 4_500)).toMatchObject({
      delivered: true,
      success: false,
      failure: false,
      strike: true,
      escalates: false,
    });
    expect(response(503)).toMatchObject({ action: 'retry', failure: true, strike: true, escalates: true });
    expect(response(403)).toMatchObject({ action: 'failed', failure: true, strike: false });
    expect(judgeAttempt({ kind: 'transport_error', elapsedMs: 5_000 })).toMatchObject({
      action: 'retry',
      failure: true,
      strike: true,
      escalates: true,
    });
  });

  it('turns Retry-After on 429 and 503 into an app pause capped at an hour', () => {
    expect(response(429, 100, 30).pauseSeconds).toBe(30);
    expect(response(503, 100, 86_400).pauseSeconds).toBe(3_600);
    expect(response(500, 100, 30).pauseSeconds).toBeNull();
    expect(response(429, 100, null).pauseSeconds).toBeNull();
  });

  it('pauses after five strikes net of fast successes, doubling only while probes fail', () => {
    const now = 1_000_000;
    let state = closed;
    for (let attempt = 0; attempt < PAUSE_STRIKES - 1; attempt++) {
      state = nextPauseState(state, response(503), now);
    }
    expect(state.pausedUntil).toBeNull();
    // A fast success takes one of the four strikes off.
    state = nextPauseState(state, response(204), now);
    expect(state.strikes).toBe(3);
    state = nextPauseState(nextPauseState(state, response(503), now), response(503), now);
    expect(state).toMatchObject({ strikes: 5, pauseLevel: 1, pausedUntil: new Date(now + MINUTE) });
    state = nextPauseState(state, response(503), now + 61_000);
    expect(state).toMatchObject({ strikes: 5, pauseLevel: 2, pausedUntil: new Date(now + 61_000 + 2 * MINUTE) });
    for (let attempt = 0; attempt < 5; attempt++) {
      state = nextPauseState(state, response(204), now + 200_000);
    }
    expect(state).toMatchObject({ strikes: 0, pauseLevel: 0 });
  });

  it('never escalates a pause on a slow 2xx, so a cold-starting receiver keeps a one-minute pause', () => {
    const now = 1_000_000;
    let state = closed;
    for (let attempt = 0; attempt < PAUSE_STRIKES; attempt++) {
      state = nextPauseState(state, response(200, 4_800), now);
    }
    expect(state).toMatchObject({ strikes: 5, pauseLevel: 0, pausedUntil: new Date(now + MINUTE) });
    state = nextPauseState(state, response(200, 4_800), now + 61_000);
    expect(state).toMatchObject({ pauseLevel: 0, pausedUntil: new Date(now + 61_000 + MINUTE) });
  });

  it('forgives one strike per quiet 10 minutes', () => {
    const struck = { strikes: 4, strikesCountedAt: new Date(0) };
    expect(currentStrikes(struck, 9 * MINUTE)).toBe(4);
    expect(currentStrikes(struck, 25 * MINUTE)).toBe(2);
    expect(currentStrikes(struck, 3 * 60 * MINUTE)).toBe(0);
    // Four strikes an hour ago, then one more: no pause.
    const later = nextPauseState({ ...closed, ...struck }, response(503), 60 * MINUTE);
    expect(later).toMatchObject({ strikes: 1, pausedUntil: null });
  });

  it('credits each quiet 10 minutes once, however many attempts follow', () => {
    const struck: PauseState = { strikes: 5, pauseLevel: 1, pausedUntil: null, strikesCountedAt: new Date(0) };
    let state = struck;
    // Five fast 403s at the ten-minute mark: a failure, but neither a strike nor a success.
    for (let attempt = 0; attempt < 5; attempt++) {
      state = nextPauseState(state, response(403), 10 * MINUTE);
    }
    expect(state).toMatchObject({ strikes: 4, pauseLevel: 1 });
    expect(currentStrikes(state, 10 * MINUTE)).toBe(4);
    // The next quiet 10 minutes forgive exactly one more.
    expect(currentStrikes(state, 20 * MINUTE)).toBe(3);
  });

  it('never pauses an endpoint that is only occasionally slow', () => {
    let state = closed;
    for (let attempt = 0; attempt < 100; attempt++) {
      state = nextPauseState(state, attempt % 3 === 0 ? response(200, 4_500) : response(204), 0);
    }
    expect(state.pausedUntil).toBeNull();
  });

  it('refills the delivery-time bucket at 30 s a minute up to 60 s', () => {
    const start = new Date(0);
    expect(availableBudgetMs(-1_000, start, 4_000)).toBe(1_000);
    expect(availableBudgetMs(50_000, start, 3_600_000)).toBe(60_000);
    expect(budgetWaitMs(-1_000)).toBe(2_002);
    expect(budgetWaitMs(1)).toBe(0);
  });

  it('spreads wake-ups by up to a tenth of the wait, and doubles the wait per refused claim', () => {
    expect(withJitter(5_000, 0)).toBe(5_000);
    expect(withJitter(5_000, 0.999)).toBe(5_999);
    expect(withJitter(3_600_000, 0.999)).toBe(3_659_940);
    expect([0, 1, 2, 5, 6, 20].map(deferralWaitMs)).toEqual([5_000, 10_000, 20_000, 160_000, 300_000, 300_000]);
  });

  it('expires logbook and workout hints, never revocations', () => {
    expect(webhookEventExpires('logbook.changed')).toBe(true);
    expect(webhookEventExpires('workout.completed')).toBe(true);
    expect(webhookEventExpires('connection.revoked')).toBe(false);
  });

  it('reads the fairness switch, defaulting to observe', () => {
    expect(readWebhookFairnessMode()).toBe('observe');
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', ' Enforce ');
    expect(readWebhookFairnessMode()).toBe('enforce');
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', 'off');
    expect(readWebhookFairnessMode()).toBe('off');
    vi.stubEnv('PARTNER_WEBHOOK_FAIRNESS_MODE', 'strict');
    expect(readWebhookFairnessMode()).toBe('observe');
  });
});
