import { describe, expect, it } from 'vite-plus/test';
import {
  availableBudgetMs,
  budgetWaitMs,
  judgeAttempt,
  nextPauseState,
  PAUSE_STRIKES,
  retryDelaySeconds,
  withJitter,
  type PauseState,
} from '../policy';

const closed: PauseState = { strikes: 0, pauseLevel: 0, pausedUntil: null };
const response = (status: number, elapsedMs = 150, retryAfterSeconds: number | null = null) =>
  judgeAttempt({ kind: 'response', status, retryAfterSeconds, elapsedMs });

describe('partner webhook delivery policy', () => {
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

  it('counts a slow 2xx as delivered, never as a success, and as a strike', () => {
    expect(response(204)).toMatchObject({ action: 'delivered', success: true, failure: false, strike: false });
    expect(response(200, 2_500)).toMatchObject({ action: 'delivered', success: false, failure: false, strike: true });
    expect(response(503)).toMatchObject({ action: 'retry', failure: true, strike: true });
    expect(response(403)).toMatchObject({ action: 'failed', failure: true, strike: false });
    expect(judgeAttempt({ kind: 'transport_error', elapsedMs: 5_000 })).toMatchObject({
      action: 'retry',
      failure: true,
      strike: true,
    });
  });

  it('turns Retry-After on 429 and 503 into an app pause capped at an hour', () => {
    expect(response(429, 100, 30).pauseSeconds).toBe(30);
    expect(response(503, 100, 86_400).pauseSeconds).toBe(3_600);
    expect(response(500, 100, 30).pauseSeconds).toBeNull();
    expect(response(429, 100, null).pauseSeconds).toBeNull();
  });

  it('pauses after five strikes net of fast successes, doubling while the endpoint keeps striking', () => {
    const now = 1_000_000;
    let state = closed;
    for (let attempt = 0; attempt < PAUSE_STRIKES - 1; attempt++) state = nextPauseState(state, response(503), now);
    expect(state.pausedUntil).toBeNull();
    // A fast success takes one of the four strikes off.
    state = nextPauseState(state, response(204), now);
    expect(state.strikes).toBe(3);
    state = nextPauseState(nextPauseState(state, response(503), now), response(503), now);
    expect(state).toMatchObject({ strikes: 5, pauseLevel: 1, pausedUntil: new Date(now + 60_000) });
    state = nextPauseState(state, response(200, 4_000), now + 61_000);
    expect(state).toMatchObject({ strikes: 5, pauseLevel: 2, pausedUntil: new Date(now + 61_000 + 120_000) });
    for (let attempt = 0; attempt < 5; attempt++) state = nextPauseState(state, response(204), now + 200_000);
    expect(state).toMatchObject({ strikes: 0, pauseLevel: 0 });
  });

  it('never pauses an endpoint that is only occasionally slow', () => {
    let state = closed;
    for (let attempt = 0; attempt < 100; attempt++)
      state = nextPauseState(state, attempt % 3 === 0 ? response(200, 3_000) : response(204), 0);
    expect(state.pausedUntil).toBeNull();
  });

  it('refills the delivery-time bucket at 30 s a minute up to 60 s', () => {
    const start = new Date(0);
    expect(availableBudgetMs(-1_000, start, 4_000)).toBe(1_000);
    expect(availableBudgetMs(50_000, start, 3_600_000)).toBe(60_000);
    expect(budgetWaitMs(-1_000)).toBe(2_002);
    expect(budgetWaitMs(1)).toBe(0);
  });

  it('spreads wake-ups by up to a tenth of the wait, between 1 s and 60 s', () => {
    expect(withJitter(5_000, 0)).toBe(5_000);
    expect(withJitter(5_000, 0.999)).toBe(5_999);
    expect(withJitter(3_600_000, 0.999)).toBe(3_659_940);
  });
});
