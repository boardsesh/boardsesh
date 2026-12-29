// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../../../lib/attempts/review';
import type { Archive } from '../../../lib/attempts/use-archive';
import { matches, phone, reviewEnding, reviewTurns } from './ending-review-phone';
import { phone as photosPhone } from '../../../lib/attempts/__tests__/ending-phone';
import { longTasks } from '../../../lib/long-tasks/registry';
import { useVideoReview } from '../use-video-review';

const flag = vi.hoisted(() => ({ isOn: false }));
vi.mock('../../../lib/long-tasks/long-tasks-flag', () => ({ isLongTasksOn: () => flag.isOn }));

const clip = (id: string, patch?: Partial<ReviewClip>): ReviewClip => ({
  id,
  durationMs: 90000,
  addedAt: 1,
  filmedMs: null,
  bytes: 1234,
  width: 720,
  height: 1280,
  outcome: null,
  project: null,
  ...patch,
});
const empty = { durationMs: 90000, count: 0 };
const split = { durationMs: 90000, count: 1, before0: 10000, split0: 15000, after0: 23000 };
const delay = () => {
  let finish!: (reading: typeof empty) => void;
  const scan = new Promise<typeof empty>((resolve) => {
    finish = resolve;
  });
  reviewTurns.mockReturnValueOnce(scan);
  return finish;
};

async function review(initial = [clip('one'), clip('two')], photos?: ReturnType<typeof photosPhone>) {
  const reviewClips = vi.fn(async () => initial);
  const finishReview = vi.fn();
  const release = photos?.release ?? vi.fn();
  const openVideo =
    photos?.openVideo ??
    vi.fn(() => ({ opened: Promise.resolve({ durationMs: 30000, uri: 'file:///video' }), release }));
  const archive = {
    owner: 'alex',
    links: photos?.archive.links,
    catalog: photos?.archive.catalog,
    run: (task: () => unknown) => task(),
    openVideo,
    current: () => true,
    uri: (id: string) => 'file:///' + id,
    reviewClips,
    finishReview,
  } as unknown as Archive;
  const hook = renderHook((focused) => useVideoReview({ archive, ...phone.resume }, focused, vi.fn()), {
    initialProps: true,
  });
  await waitFor(() => expect(hook.result.current.loaded).toBe(true));
  return {
    ...hook,
    finishReview,
    openVideo,
    release,
    refresh: async (next: ReviewClip[]) => {
      reviewClips.mockResolvedValue(next);
      phone.revision++;
      hook.rerender(true);
      await waitFor(() => expect(hook.result.current.clips).toBe(next));
    },
  };
}

beforeEach(() => {
  reviewTurns.mockReset().mockResolvedValue(empty);
  reviewEnding.mockReset().mockResolvedValue({});
  matches.mockReturnValue({
    matches: new Map(),
    outcomes: new Map(),
    logs: new Map(),
    sends: [],
    recent: [],
    loading: false,
    since: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('checks only available originals over a minute and never labels, copies or saves them', async () => {
  reviewTurns.mockResolvedValueOnce(split);
  const { result, finishReview } = await review([
    clip('exact', { durationMs: 60000 }),
    clip('short', { durationMs: 6000 }),
    clip('gone', { missing: true }),
    clip('split', { needsConfirmation: true }),
    clip('unverified', { link: 'here' }),
    clip('long'),
    clip('other', { outcome: 'send' }),
  ]);
  expect(result.current.batchTurns?.pending).toBe(2);
  expect(reviewTurns).not.toHaveBeenCalled();
  await act(async () => result.current.batchTurns?.start());
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['long', 'other']);
  expect(result.current.batchTurns).toMatchObject({ found: 1, pending: 0 });
  act(() => result.current.batchTurns?.review());
  expect(result.current.splitting).toBe(true);
  expect(result.current.reading?.clip.id).toBe('long');
  expect(result.current.turnSuggestions).toEqual({ breaks: [{ at: 15000, before: 10000, after: 23000 }] });
  act(() => result.current.back());
  expect(result.current.place.screen).toBe('list');
  expect(result.current.batchTurns).toMatchObject({ reviewed: 1, found: 0 });
  expect(result.current.clips.map((c) => c.outcome)).toEqual([null, null, null, null, null, null, 'send']);
  expect(finishReview).not.toHaveBeenCalled();
  expect(reviewEnding).not.toHaveBeenCalled();
});

it.each([90_000, 419_998, 420_050])(
  'carries a verified %i ms movie from the batch into split review',
  async (durationMs) => {
    const photos = photosPhone();
    const source = photos.read();
    const movie = {
      uri: 'file:///normal',
      durationMs,
      isCopy: false,
      ...(durationMs === 90_000 && { slowMotionDurationMs: source.durationMs }),
    };
    photos.openVideo.mockReturnValue({ opened: Promise.resolve(movie), release: photos.release });
    reviewTurns.mockResolvedValueOnce({ ...split, durationMs });
    const { result } = await review([source, clip('short', { durationMs: 50_000 })], photos);
    await act(async () => result.current.endings?.start());
    expect(result.current.batchTurns).toMatchObject({ pending: 1, disabled: false });
    await act(async () => result.current.batchTurns?.start());
    expect(result.current.batchTurns).toMatchObject({ pending: 0, found: 1, mismatched: 0 });
    act(() => result.current.batchTurns?.review());
    expect(result.current.splitting).toBe(true);
    expect(result.current.reading?.clip.durationMs).toBe(source.durationMs);
    expect(result.current.turnSuggestions).toEqual({
      breaks: [{ at: 15000, before: 10000, after: 23000 }],
      openedMs: durationMs,
    });
    expect(reviewTurns).toHaveBeenCalledOnce();
    expect(photos.release).toHaveBeenCalledTimes(2);
  },
);

it('leaves a known minute of normal-speed footage out of the long-video check', async () => {
  const photos = photosPhone();
  const source = photos.read();
  const movie = { uri: 'file:///normal', durationMs: 60_000, isCopy: false, slowMotionDurationMs: source.durationMs };
  photos.openVideo.mockReturnValue({ opened: Promise.resolve(movie), release: photos.release });
  const { result } = await review([source, clip('other-long')], photos);
  await act(async () => result.current.endings?.start());
  expect(result.current.endings?.playbackLengths?.get(source.id)).toBe(60_000);
  await act(async () => result.current.batchTurns?.start());
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['other-long']);
});

it('keeps a native interruption ahead of a lost Photos revision in a batch', async () => {
  const photos = photosPhone();
  photos.look.mockResolvedValue(new Set());
  reviewTurns.mockResolvedValueOnce({ unavailable: 1, movedAway: 1 });
  const { result } = await review([photos.read(), clip('later')], photos);
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 2, failed: 1, found: 0 });
  expect(reviewTurns).toHaveBeenCalledOnce();
  expect(photos.release).toHaveBeenCalledOnce();
});

it.each([60_000, 59_990])(
  'skips Vision when opening a listed long video reveals %i ms before any finish check',
  async (durationMs) => {
    const photos = photosPhone();
    const source = photos.read();
    const movie = { uri: 'file:///normal', durationMs, isCopy: false, slowMotionDurationMs: source.durationMs };
    photos.openVideo.mockReturnValue({ opened: Promise.resolve(movie), release: photos.release });
    const { result } = await review([source, clip('short', { durationMs: 5000 })], photos);
    expect(result.current.batchTurns?.pending).toBe(1);
    await act(async () => result.current.batchTurns?.start());
    expect(photos.release).toHaveBeenCalledOnce();
    expect(photos.look).toHaveBeenCalledOnce();
    expect(result.current.batchTurns).toBeUndefined();
    expect(reviewTurns).not.toHaveBeenCalled();
  },
);

it.each(['unverified', 'different opening'])(
  'rechecks a cached %s when a finish scan establishes another timeline',
  async (reason) => {
    const photos = photosPhone();
    const source = photos.read();
    const movie = { uri: 'file:///normal', durationMs: 90_000, isCopy: false, slowMotionDurationMs: source.durationMs };
    const first =
      reason === 'unverified'
        ? { ...movie, slowMotionDurationMs: undefined }
        : { ...movie, durationMs: source.durationMs + 2 };
    photos.openVideo
      .mockReturnValueOnce({ opened: Promise.resolve(first), release: photos.release })
      .mockReturnValue({ opened: Promise.resolve(movie), release: photos.release });
    if (reason !== 'unverified') {
      reviewTurns.mockResolvedValueOnce({ ...split, durationMs: first.durationMs });
    }
    reviewTurns.mockResolvedValueOnce(split);
    const { result } = await review([source, clip('short', { durationMs: 5000 })], photos);
    await act(async () => result.current.batchTurns?.start());
    expect(result.current.batchTurns).toMatchObject(
      reason === 'unverified' ? { pending: 0, mismatched: 1 } : { pending: 0, found: 1 },
    );
    await act(async () => result.current.endings?.start());
    expect(result.current.batchTurns).toMatchObject({ pending: 1, mismatched: 0, found: 0 });
    await act(async () => result.current.batchTurns?.start());
    act(() => result.current.batchTurns?.review());
    expect(result.current.turnSuggestions?.openedMs).toBe(movie.durationMs);
  },
);

it('retries a missing slow-motion proof when the same duration is verified again', async () => {
  const photos = photosPhone();
  const source = photos.read();
  const normal = { uri: 'file:///normal', durationMs: 90_000, isCopy: false };
  const verified = { ...normal, slowMotionDurationMs: source.durationMs };
  photos.openVideo
    .mockReturnValueOnce({ opened: Promise.resolve(verified), release: photos.release })
    .mockReturnValueOnce({ opened: Promise.resolve(normal), release: photos.release })
    .mockReturnValue({ opened: Promise.resolve(verified), release: photos.release });
  reviewEnding.mockResolvedValueOnce({ unavailable: 1 });
  reviewTurns.mockResolvedValueOnce(split);
  const { result } = await review([source, clip('short', { durationMs: 5_000 })], photos);
  await act(async () => result.current.endings?.start());
  expect(result.current.endings?.interrupted).toBe(true);
  expect(result.current.endings?.playbackLengths?.get(source.id)).toBe(90_000);
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 0, mismatched: 1 });
  await act(async () => result.current.endings?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 1, mismatched: 0 });
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 0, found: 1 });
  expect(reviewTurns).toHaveBeenCalledOnce();
});

it('checks one video at a time, rejects competing actions and resumes after Stop', async () => {
  reviewTurns.mockResolvedValueOnce(split);
  const finish = delay();
  const { result } = await review([clip('one'), clip('two'), clip('three')]);
  act(() => {
    const previous = result.current;
    previous.batchTurns?.start();
    previous.batchTurns?.start();
    void previous.endings?.start();
  });
  await waitFor(() => expect(result.current.batchTurns?.progress).toEqual({ checked: 1, total: 3 }));
  expect(reviewTurns).toHaveBeenCalledTimes(2);
  expect(reviewEnding).not.toHaveBeenCalled();
  expect(result.current.busy).toBe(true);
  await act(async () => {
    result.current.batchTurns?.stop();
    finish(split);
  });
  expect(result.current.batchTurns).toMatchObject({ pending: 2, found: 1 });
  await act(async () => result.current.batchTurns?.start());
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['one', 'two', 'two', 'three']);
  expect(result.current.batchTurns).toMatchObject({ pending: 0, found: 1 });
});

it('keeps failures distinct from no breaks, stops for heat, and retries only outstanding videos', async () => {
  reviewTurns
    .mockRejectedValueOnce(new Error('unreadable'))
    .mockResolvedValueOnce(empty)
    .mockResolvedValueOnce({ cooling: 1 });
  const { result } = await review([clip('one'), clip('two'), clip('three'), clip('four')]);
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 3, failed: 1, cooling: true, found: 0 });
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 0, failed: 0, cooling: false, found: 0 });
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['one', 'two', 'three', 'one', 'three', 'four']);
});

it('drops an interrupted read when the screen loses focus', async () => {
  const finish = delay();
  const { result, rerender } = await review();
  act(() => result.current.batchTurns?.start());
  rerender(false);
  await act(async () => finish(split));
  rerender(true);
  expect(result.current.batchTurns).toMatchObject({ pending: 2, found: 0 });
  expect(reviewTurns).toHaveBeenCalledTimes(1);
});

it.each([{ unavailable: 1 }, { unavailable: 1, movedAway: 1 }])(
  'offers a retry and pauses the queue when Vision stops (%j)',
  async (stopped) => {
    reviewTurns.mockResolvedValueOnce(stopped);
    const { result } = await review();
    await act(async () => result.current.batchTurns?.start());
    expect(result.current.batchTurns).toMatchObject({ pending: 2, failed: 1, found: 0 });
    expect(reviewTurns).toHaveBeenCalledTimes(1);
    await act(async () => result.current.batchTurns?.start());
    expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['one', 'one', 'two']);
  },
);

it('stops in the background even if the read succeeds after cancellation', async () => {
  const finish = delay();
  const { result } = await review();
  const { AppState } = await import('react-native');
  const watching = vi.spyOn(AppState, 'addEventListener');
  act(() => result.current.batchTurns?.start());
  const [, listener] = watching.mock.calls.find(([event]) => event === 'change')!;
  await act(async () => {
    listener('background');
    finish(split);
  });
  expect(result.current.batchTurns).toMatchObject({ pending: 2, found: 0 });
  expect(reviewTurns).toHaveBeenCalledTimes(1);
});

it('does not open a queued Photos source replaced since the tap', async () => {
  const finish = delay();
  const photo = clip('two', { link: 'here', sourceRevision: 1 });
  const { result, refresh, openVideo } = await review([clip('one'), photo, clip('three')]);
  act(() => result.current.batchTurns?.start());
  await refresh([clip('one'), { ...photo, sourceRevision: 2 }, clip('three')]);
  await act(async () => finish(empty));
  expect(openVideo).not.toHaveBeenCalled();
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['one', 'three']);
  expect(result.current.batchTurns).toMatchObject({ pending: 1, failed: 0 });
});

it('explains a different Photos length once and excludes it on subsequent checks', async () => {
  const photo = clip('two', { link: 'here', sourceRevision: 1 });
  const { result, openVideo, release } = await review([photo, clip('one')]);
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns).toMatchObject({ pending: 0, failed: 0, mismatched: 1 });
  expect(release).toHaveBeenCalledTimes(1);
  expect(reviewTurns).toHaveBeenCalledTimes(1);
  await act(async () => result.current.batchTurns?.start());
  expect(openVideo).toHaveBeenCalledTimes(1);
  await act(async () => result.current.endings?.start());
  expect(result.current.endings?.skipReasons.get('two')).toBe('duration');
  expect(result.current.batchTurns).toMatchObject({ pending: 0, mismatched: 0 });
});

it('checks only originals still over a minute after accepting trims and leaves both choices intact', async () => {
  reviewEnding
    .mockResolvedValueOnce({ setupStartMs: 30000, setupDurationMs: 90000 })
    .mockResolvedValueOnce({ setupStartMs: 20000, setupDurationMs: 90000 });
  const { result } = await review();
  await act(async () => result.current.endings?.start());
  act(() => result.current.endings?.trims?.apply());
  expect(result.current.batchTurns?.pending).toBe(1);
  await act(async () => result.current.batchTurns?.start());
  expect(reviewTurns.mock.calls.map((call) => call[2])).toEqual(['two']);
  expect(result.current.endings?.trims?.selected.size).toBe(2);
});

it('rejects a stale source and closes an editor after an edit', async () => {
  reviewTurns.mockResolvedValue(split);
  const { result, refresh } = await review();
  await act(async () => result.current.batchTurns?.start());
  expect(result.current.batchTurns?.found).toBe(2);
  await refresh([clip('one', { sourceRevision: 2, version: 'other' }), clip('two')]);
  expect(result.current.batchTurns).toMatchObject({ pending: 1, found: 1 });
  act(() => result.current.batchTurns?.review());
  expect(result.current.reading?.clip.id).toBe('two');
  await refresh([clip('one', { sourceRevision: 2, version: 'other' }), clip('two', { durationMs: 95000 })]);
  expect(result.current.splitting).toBe(false);
  expect(result.current.turnSuggestions).toBeUndefined();
  expect(result.current.batchTurns).toMatchObject({ pending: 2, found: 0 });
});

it.each([true, false])('has a row while it looks, which stops it, with the flag at %s', async (isOn) => {
  flag.isOn = isOn;
  longTasks.setOwner('alex');
  const finish = delay();
  const { result } = await review();
  expect(longTasks.ids()).toEqual([]);
  act(() => result.current.batchTurns?.start());
  const row = longTasks.get('find-tries:batch');
  expect(row?.progress).toEqual(isOn ? { type: 'units', done: 0, total: 2, unit: 'videos' } : undefined);
  await act(async () => {
    longTasks.actions('find-tries:batch').stop?.();
    finish(empty);
  });
  expect(longTasks.ids()).toEqual([]);
  flag.isOn = false;
});
