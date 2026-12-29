// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { matches, phone, reviewEnding } from './ending-review-phone';
import { endingScan } from '../../../lib/attempts/ending-scan-engine';
import { useVideoReview } from '../use-video-review';

// Save while the iPhone checks how the videos end: only the one that is being read stays behind.

const flag = vi.hoisted(() => ({ isOn: true }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

const project = { tickUuid: 'tick', climbUuid: 'climb', climbName: 'Slab' };
const ids = ['first', 'second', 'third'];
const clips = ids.map((id) => ({ id, filmedMs: 1, durationMs: 20_000, project, outcome: null }));

beforeEach(() => {
  flag.isOn = true;
  reviewEnding.mockReset();
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map(ids.map((id) => [id, { outcome: 'send', source: 'log' }])),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
});
afterEach(() => {
  cleanup();
  endingScan.forget();
});

/** A review of three videos that Save can take, with the check at the first of them. */
async function checking() {
  const reads = ids.map(() => Promise.withResolvers<object>());
  reads.forEach(({ promise }) => reviewEnding.mockReturnValueOnce(promise));
  const saving = Promise.withResolvers<void>();
  const finishReview = vi.fn(async (_ids: string[], _accepted: ReadonlyMap<string, unknown>) => saving.promise);
  const archive = {
    key: 'owner',
    current: () => true,
    uri: () => 'file:///movie.mp4',
    reviewClips: async () => clips,
    finishReview,
  } as unknown as Archive;
  const review = renderHook(() => useVideoReview({ archive, ...phone.resume }, true, vi.fn()));
  await waitFor(() => expect(review.result.current.count).toBe(3));
  await act(async () => {
    void review.result.current.endings?.start();
  });
  const saved = () => finishReview.mock.calls.map(([filed]) => filed);
  return { ...review, reads, saving, saved, archive };
}
const idsIn = (videos: readonly ReviewClip[]) => videos.map(({ id }) => id);

it('files all but the video that is being read, which waits for the next Save', async () => {
  const { result, reads, saving, saved, archive } = await checking();
  expect(result.current.count).toBe(2);
  await act(async () => result.current.finish());
  expect(saved()).toEqual([['second', 'third']]);
  // Saving is no turn away from the list.
  expect(endingScan.isRunning(archive)).toBe(true);
  await act(async () => saving.resolve());
  expect(result.current.place.screen).toBe('saved');
  expect(idsIn(result.current.clips)).toEqual(['first']);
  expect(endingScan.isBeingRead('first')).toBe(true);
  await act(async () => reads[0].resolve({}));
  // The ones that were filed meanwhile are not read any more.
  expect(reviewEnding).toHaveBeenCalledTimes(1);
  expect(endingScan.state().run?.status).toBe('done');
  act(() => result.current.showList());
  expect(result.current.count).toBe(1);
  await act(async () => result.current.finish());
  expect(saved()).toEqual([['second', 'third'], ['first']]);
});

it('has nothing to file while the only one left is being read', async () => {
  const { result, saving, saved } = await checking();
  await act(async () => result.current.finish());
  await act(async () => saving.resolve());
  act(() => result.current.showList());
  expect(result.current.count).toBe(0);
  await act(async () => result.current.finish());
  expect(saved()).toHaveLength(1);
});

it('sets the check aside on the saved screen when there is no list of tasks to see it in', async () => {
  flag.isOn = false;
  const { result, saving, saved } = await checking();
  await act(async () => result.current.finish());
  expect(endingScan.state().isRunning).toBe(true);
  await act(async () => saving.resolve());
  expect(saved()).toEqual([['second', 'third']]);
  await waitFor(() => expect(endingScan.state().run?.status).toBe('set-aside'));
});
