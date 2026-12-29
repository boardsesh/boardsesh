// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { endingScan } from '../ending-scan-engine';
import type { ReviewClip } from '../review';
import { scanRun } from '../scan-run';
import type { Archive } from '../use-archive';
import { useEndingScan } from '../use-ending-scan';

// What becomes of the check when its review closes: it goes on with the `long-tasks` flag on, and ends with it off.

const flag = vi.hoisted(() => ({ isOn: true }));
const native = vi.hoisted(() => ({
  reserveEnding: vi.fn(() => 'token'),
  cancelEnding: vi.fn(),
  reviewEnding: vi.fn<() => Promise<EndingReading>>(),
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
vi.mock('../../long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

const clip = (id: string) => ({ id, outcome: null, durationMs: 20_000 }) as unknown as ReviewClip;
const archive = { current: () => true, key: 'current', uri: () => 'file:///movie.mp4' } as unknown as Archive;
const clips = [clip('a'), clip('b')];
const SEND: EndingReading = { anchorMs: 15_000, rank: 0.95 };

beforeEach(() => {
  flag.isOn = true;
  native.cancelEnding.mockClear();
  native.reviewEnding.mockReset().mockResolvedValue(SEND);
});
afterEach(() => {
  cleanup();
  endingScan.forget();
});

async function startedReview() {
  const first = Promise.withResolvers<EndingReading>();
  native.reviewEnding.mockReturnValueOnce(first.promise);
  const review = renderHook(() => useEndingScan(archive, clips, true));
  let job: Promise<void> | undefined;
  await act(async () => {
    job = review.result.current?.start();
  });
  return { ...review, first, done: () => job };
}

describe('closing the review mid-check', () => {
  it('goes on with the flag on, and the next review shows how far it is', async () => {
    const { unmount, first, done } = await startedReview();
    unmount();
    expect(scanRun.now()).toEqual({ checked: 0, total: 2 });
    // It opens without its videos and busy, as it does while it reads them.
    const again = renderHook(({ list, enabled }) => useEndingScan(archive, list, enabled), {
      initialProps: { list: [] as ReviewClip[], enabled: true },
    });
    again.rerender({ list: [], enabled: false });
    again.rerender({ list: clips, enabled: true });
    expect(again.result.current).toMatchObject({ running: true, checked: 0, total: 2 });
    expect(native.cancelEnding).not.toHaveBeenCalled();
    await act(async () => {
      first.resolve(SEND);
      await done();
    });
    expect(again.result.current).toMatchObject({ running: false, checked: 2, total: 2 });
  });

  it('ends with the flag off, and the video that was being read is left for the next check', async () => {
    flag.isOn = false;
    const { unmount, first, done } = await startedReview();
    unmount();
    expect(scanRun.now()).toBeNull();
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    first.resolve(SEND);
    await done();
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    const again = renderHook(() => useEndingScan(archive, clips, true));
    expect(again.result.current).toMatchObject({ running: false, checked: 0, interrupted: false });
  });
});
