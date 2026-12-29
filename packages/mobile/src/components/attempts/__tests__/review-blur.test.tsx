// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
// First: it stands in for the phone, and the engine reads that as it loads.
import { matches, phone, reviewEnding } from './ending-review-phone';
import { endingScan } from '../../../lib/attempts/ending-scan-engine';
import type { ReviewClip } from '../../../lib/attempts/review';
import { scanRun } from '../../../lib/attempts/scan-run';
import type { Archive } from '../../../lib/attempts/use-archive';
import { useVideoReview } from '../use-video-review';

const flag = vi.hoisted(() => ({ isOn: false }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

afterEach(() => {
  cleanup();
  endingScan.forget();
});

it.each([
  [false, 'ends'],
  [true, 'goes on'],
])('with the long-tasks flag %s, the check %s when another screen covers the review', async (isOn) => {
  flag.isOn = isOn;
  const clips = [{ id: 'one', filmedMs: 1, durationMs: 20_000, outcome: null, project: null } as unknown as ReviewClip];
  matches.mockReturnValue({ matches: new Map(), outcomes: new Map(), logs: new Map(), sends: [], recent: [] });
  reviewEnding.mockReturnValue(new Promise(() => {}));
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
  } as unknown as Archive;
  const { result, rerender } = renderHook(
    (focused: boolean) => useVideoReview({ archive, ...phone.resume }, focused, vi.fn()),
    { initialProps: true },
  );
  await waitFor(() => expect(result.current.endings?.enabled).toBe(true));
  act(() => void result.current.endings?.start());
  expect(scanRun.now()).toEqual({ checked: 0, total: 1 });
  rerender(false);
  expect(scanRun.now() !== null).toBe(isOn);
});
