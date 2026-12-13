// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

const spies = vi.hoisted(() => ({ shouldRequestSessionStoreReview: vi.fn(async () => true) }));

vi.mock('../../store-review', () => ({
  SESSION_STORE_REVIEW_CANDIDATE_PARAM: '1',
  shouldRequestSessionStoreReview: spies.shouldRequestSessionStoreReview,
}));

import { combinePostSessionPrompt, usePostSessionPrompt } from '../use-post-session-prompt';

const summary = { sessionId: 'session-1', totalSends: 7 };

beforeEach(() => {
  vi.clearAllMocks();
  spies.shouldRequestSessionStoreReview.mockResolvedValue(true);
});
afterEach(() => cleanup());

describe('usePostSessionPrompt', () => {
  it('gives the review the screen when it is actually going to fire', async () => {
    const { result } = renderHook(() => usePostSessionPrompt(summary, '1'));
    await waitFor(() => expect(result.current).toBe('review'));
  });

  // The whole reason this hook exists: totalSends is 7, so the bare eligibility
  // predicate is true, but the 90-day cooldown means no review appears — and the
  // offline offer is exactly what should take that slot.
  it('hands the screen to the offline offer when the review is on cooldown', async () => {
    spies.shouldRequestSessionStoreReview.mockResolvedValue(false);
    const { result } = renderHook(() => usePostSessionPrompt(summary, '1'));
    await waitFor(() => expect(result.current).toBe('offline'));
  });

  it('never consults the review when the screen was not opened as a candidate', async () => {
    const { result } = renderHook(() => usePostSessionPrompt(summary, undefined));
    await waitFor(() => expect(result.current).toBe('offline'));
    expect(spies.shouldRequestSessionStoreReview).not.toHaveBeenCalled();
  });

  it('resolves the review decision once, not on every render', async () => {
    const { result, rerender } = renderHook(() => usePostSessionPrompt(summary, '1'));
    await waitFor(() => expect(result.current).toBe('review'));
    rerender();
    rerender();
    expect(spies.shouldRequestSessionStoreReview).toHaveBeenCalledTimes(1);
  });

  it('reports no prompt without a summary', async () => {
    const { result } = renderHook(() => usePostSessionPrompt(null, '1'));
    await waitFor(() => expect(result.current).toBe('none'));
  });

  it('gives the review the slot over an eligible Strava offer', async () => {
    const { result } = renderHook(() => usePostSessionPrompt(summary, '1', true));
    await waitFor(() => expect(result.current).toBe('review'));
  });

  it('gives Strava the slot over the offline offer when the review stays quiet', async () => {
    spies.shouldRequestSessionStoreReview.mockResolvedValue(false);
    const { result } = renderHook(() => usePostSessionPrompt(summary, '1', true));
    await waitFor(() => expect(result.current).toBe('strava'));
  });

  it('waits for Strava eligibility instead of handing the slot to the offline offer', async () => {
    spies.shouldRequestSessionStoreReview.mockResolvedValue(false);
    const { result, rerender } = renderHook(
      ({ eligible }: { eligible: boolean | 'pending' }) => usePostSessionPrompt(summary, '1', eligible),
      { initialProps: { eligible: 'pending' as boolean | 'pending' } },
    );
    await waitFor(() => expect(spies.shouldRequestSessionStoreReview).toHaveBeenCalled());
    expect(result.current).toBe('pending');
    rerender({ eligible: false });
    await waitFor(() => expect(result.current).toBe('offline'));
  });

  // The offer's impression starts the 72 h cooldown, and a connect makes the
  // climber `connected`: both turn eligibility false while the card is up.
  it('keeps Strava in the slot when eligibility flips after the decision', async () => {
    spies.shouldRequestSessionStoreReview.mockResolvedValue(false);
    const { result, rerender } = renderHook(
      ({ eligible }: { eligible: boolean | 'pending' }) => usePostSessionPrompt(summary, '1', eligible),
      { initialProps: { eligible: true as boolean | 'pending' } },
    );
    await waitFor(() => expect(result.current).toBe('strava'));
    rerender({ eligible: false });
    expect(result.current).toBe('strava');
    rerender({ eligible: 'pending' });
    expect(result.current).toBe('strava');
  });

  it('decides afresh for another session', async () => {
    spies.shouldRequestSessionStoreReview.mockResolvedValue(false);
    const { result, rerender } = renderHook(
      ({ id, eligible }: { id: string; eligible: boolean }) =>
        usePostSessionPrompt({ sessionId: id, totalSends: 7 }, '1', eligible),
      { initialProps: { id: 'session-1', eligible: true } },
    );
    await waitFor(() => expect(result.current).toBe('strava'));
    rerender({ id: 'session-2', eligible: false });
    await waitFor(() => expect(result.current).toBe('offline'));
  });
});

describe('combinePostSessionPrompt', () => {
  it('orders review > strava > offline', () => {
    expect(combinePostSessionPrompt('review', true)).toBe('review');
    expect(combinePostSessionPrompt('no_review', true)).toBe('strava');
    expect(combinePostSessionPrompt('no_review', false)).toBe('offline');
  });

  it('stays pending while either half is unknown, unless the review takes the slot', () => {
    expect(combinePostSessionPrompt('pending', true)).toBe('pending');
    expect(combinePostSessionPrompt('no_review', 'pending')).toBe('pending');
    expect(combinePostSessionPrompt('review', 'pending')).toBe('review');
  });

  it('reports nothing without a session', () => {
    expect(combinePostSessionPrompt('none', true)).toBe('none');
  });
});
