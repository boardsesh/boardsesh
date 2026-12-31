// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import { createEndingScan } from '../ending-scan-engine';
import { readTurns } from '../read-ending';
import { scanRun, type ScanNow } from '../scan-run';
import { clip, opened, phone } from './ending-phone';
import { versionText } from './linked-phone';

const native = vi.hoisted(() => ({
  reserveEnding: vi.fn(() => 'reservation'),
  cancelEnding: vi.fn(),
  reviewOpenEnding: vi.fn<() => Promise<EndingReading>>(),
  reviewEnding: vi.fn(async () => ({})),
  reviewTurns: vi.fn(),
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it.each([-50, -2, 2, 50])('checks a local movie %i ms off and keeps the replay within both lengths', async (delta) => {
  const { mount, openVideo, release, look } = phone();
  const durationMs = clip.durationMs + delta;
  const end = Math.min(durationMs, clip.durationMs);
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs }), release });
  native.reviewOpenEnding.mockResolvedValueOnce({
    rank: 0.9,
    anchorMs: end - 1000,
    trimStartMs: 400_000,
    trimEndMs: end,
  });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(openVideo).toHaveBeenCalledWith(clip.id, { network: false, original: true });
  expect(result.current).toMatchObject({ checked: 1, skipped: 0 });
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([end / 1000 - 5, end / 1000]);
  expect(result.current?.trims?.offered.get(clip.id)).toEqual({ startMs: 400_000, endMs: end });
  expect(look).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it('uses the verified normal-speed timeline for replay, trim and splitting tries', async () => {
  const { mount, read, archive, openVideo, release, look } = phone();
  const normal = { ...opened, durationMs: 60_000, slowMotionDurationMs: clip.durationMs };
  openVideo.mockReturnValue({ opened: Promise.resolve(normal), release });
  native.reviewOpenEnding.mockResolvedValueOnce({
    rank: 0.9,
    anchorMs: 59_000,
    trimStartMs: 30_000,
    trimEndMs: 60_000,
  });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, skipped: 0 });
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([55, 60]);
  expect(result.current?.playbackLengths?.get(clip.id)).toBe(60_000);
  expect(result.current?.trims?.offered.get(clip.id)).toEqual({ startMs: 30_000, endMs: 60_000 });
  expect(look).toHaveBeenCalledOnce();
  native.reviewTurns.mockResolvedValueOnce({ count: 0, durationMs: normal.durationMs });
  expect(await readTurns(archive, read(), new AbortController().signal)).toEqual({ breaks: [], openedMs: 60_000 });
  expect(native.reviewTurns).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(2);
});

it('keeps scanner interruptions but no timings when the Photos version check fails', async () => {
  const { archive, read, look } = phone();
  look.mockResolvedValue(new Set());
  native.reviewTurns
    .mockResolvedValueOnce({ unavailable: 1, movedAway: 1, durationMs: clip.durationMs })
    .mockResolvedValueOnce({ unavailable: 1, cooling: 1, durationMs: clip.durationMs });
  const { signal } = new AbortController();
  expect(await readTurns(archive, read(), signal)).toEqual({ breaks: 'failed', issue: 'interrupted' });
  expect(await readTurns(archive, read(), signal)).toEqual({ breaks: 'cooling' });
});

it('keeps only the verified playback length on a decoder failure', async () => {
  const { mount, openVideo, release } = phone();
  const normal = { ...opened, durationMs: 60_000, slowMotionDurationMs: clip.durationMs };
  openVideo.mockReturnValue({ opened: Promise.resolve(normal), release });
  native.reviewOpenEnding.mockResolvedValueOnce({ unreadable: 1 });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.playbackLengths?.get(clip.id)).toBe(60_000);
  expect(result.current?.skipReasons.get(clip.id)).toBe('unreadable');
  expect(result.current?.hints.size).toBe(0);
  expect(result.current?.defaults.get(clip.id)?.isDisputed).toBe(true);
});

it.each([
  [60_000, clip.durationMs + 1],
  [60_000, Number.NaN],
  [clip.durationMs + 1000, clip.durationMs],
  [0, clip.durationMs],
])('rejects an unverified slow-motion timeline (%i, %i)', async (durationMs, slowMotionDurationMs) => {
  const { mount, openVideo, release } = phone();
  openVideo.mockReturnValue({ opened: Promise.resolve({ ...opened, durationMs, slowMotionDurationMs }), release });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.skipReasons.get(clip.id)).toBe('duration');
  expect(native.reviewOpenEnding).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

it.each([-50, -2, 2, 50])('offers just the setup cut when the opened movie differs by %i ms', async (delta) => {
  const { mount, read, openVideo, release } = phone();
  const durationMs = clip.durationMs + delta;
  const endMs = Math.min(durationMs, clip.durationMs);
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs }), release });
  native.reviewOpenEnding.mockResolvedValueOnce({
    setupStartMs: 3000,
    setupDurationMs: durationMs,
    anchorMs: endMs - 1000,
    rank: 0.2,
    matchReview: 0,
  });
  const { result, rerender } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([endMs / 1000 - 5, endMs / 1000]);
  expect(result.current?.trims?.offered.get(clip.id)).toEqual({ startMs: 3000, endMs });
  expect(result.current?.trims?.selected.size).toBe(0);
  act(() => result.current?.trims?.apply());
  expect(result.current?.trims?.selected.get(clip.id)).toEqual({ startMs: 3000, endMs });
  rerender([{ ...read(), durationMs: clip.durationMs - 2 }]);
  expect(result.current?.trims).toBeUndefined();
  expect(result.current?.hints.has(clip.id)).toBe(false);
  expect(result.current?.checked).toBe(0);
  expect(result.current?.skipReasons.get(clip.id)).toBe('duration');
  expect(result.current?.defaults.get(clip.id)?.isDisputed).toBe(true);
});

it.each([
  { setupStartMs: 3000, setupDurationMs: clip.durationMs },
  { setupStartMs: clip.durationMs - 20_999, setupDurationMs: clip.durationMs + 50 },
  { setupStartMs: 3000, setupDurationMs: clip.durationMs + 50, anchorMs: clip.durationMs },
])('rejects a setup cut that fails the movie or playback bounds', async (reading) => {
  const { mount, openVideo, release } = phone();
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs: clip.durationMs + 50 }), release });
  native.reviewOpenEnding.mockResolvedValueOnce(reading);
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.trims).toBeUndefined();
});

it('keeps a bystander warning without the old loop when the length changes before retry', async () => {
  const { mount, read } = phone();
  native.reviewOpenEnding
    .mockResolvedValueOnce({ reviewOnlyStartMs: clip.durationMs - 5000 })
    .mockResolvedValueOnce({ rank: 0.1, anchorMs: 410_000, setupStartMs: 3000, setupDurationMs: clip.durationMs });
  const { result, rerender } = mount([read()], 'try');
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([415, 420]);
  rerender([{ ...read(), durationMs: clip.durationMs - 2 }]);
  expect(result.current?.hints.size).toBe(0);
  await act(async () => result.current?.start());
  expect(result.current?.checked).toBe(1);
  expect(result.current?.hints.get(clip.id)).toEqual({ priority: 'check', needsConfirmation: true });
  expect(result.current?.defaults.size).toBe(0);
  expect(result.current?.trims).toBeUndefined();
});

it.each([0.35, 0.6, 0.9])(
  'keeps a logged attempt disputed after a length change and a weaker retry (%s)',
  async (rank) => {
    const { mount, read } = phone();
    native.reviewOpenEnding
      .mockResolvedValueOnce({ rank, anchorMs: 416_000 })
      .mockResolvedValueOnce({ rank: 0.1, anchorMs: 410_000 });
    const { result, rerender } = mount([read()], 'try');
    await act(async () => result.current?.start());
    expect(result.current?.defaults.size).toBe(0);
    rerender([{ ...read(), durationMs: clip.durationMs - 2 }]);
    expect(result.current?.hints.size).toBe(0);
    expect(result.current?.defaults.size).toBe(0);
    await act(async () => result.current?.start());
    expect(result.current?.defaults.size).toBe(0);
    expect(result.current?.hints.get(clip.id)).toEqual({
      priority: 'check',
      needsConfirmation: true,
      loop: [406.5, 411.5],
    });
  },
);

it('withholds a cut that would run past the end in Photos', async () => {
  const { mount, openVideo, release } = phone();
  const durationMs = clip.durationMs + 30;
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs }), release });
  native.reviewOpenEnding.mockResolvedValueOnce({
    rank: 0.9,
    anchorMs: 418_000,
    trimStartMs: 400_000,
    trimEndMs: durationMs,
  });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([414.5, 419.5]);
  expect(result.current?.trims).toBeUndefined();
});

it.each([clip.durationMs - 51, clip.durationMs + 51, 0, Number.NaN, clip.durationMs + 0.5])(
  'rejects incompatible lengths (%s) before scanning and leaves the logbook guess disputed',
  async (durationMs) => {
    const { mount, release, openVideo } = phone();
    openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs }), release });
    const { result } = mount();
    await act(async () => result.current?.start());
    expect(result.current?.skipReasons.get(clip.id)).toBe('duration');
    expect(result.current?.defaults.get(clip.id)?.isDisputed).toBe(true);
    expect(native.reviewOpenEnding).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  },
);

it('rejects an edit even if the duration is almost identical', async () => {
  const { mount, row, openVideo, release } = phone();
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs: clip.durationMs - 2 }), release });
  native.reviewOpenEnding.mockImplementationOnce(async () => {
    row.version = versionText({ durationMs: clip.durationMs, edited: true, editedAtMs: 1 });
    return { rank: 0.9, anchorMs: 415_000, trimStartMs: 400_000, trimEndMs: 417_000 };
  });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.skipReasons.get(clip.id)).toBe('verification');
  expect(result.current?.trims).toBeUndefined();
  expect(result.current?.hints.size).toBe(0);
});

it.each([-50, -2, 2, 50])('splits on the movie timeline when Photos differs by %i ms', async (delta) => {
  const { read, archive, openVideo, release, look } = phone();
  const durationMs = clip.durationMs + delta;
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs }), release });
  native.reviewTurns.mockResolvedValueOnce({
    durationMs,
    count: 1,
    before0: 7500,
    split0: 10_000,
    after0: 12_500,
  });
  expect(await readTurns(archive, read(), new AbortController().signal)).toEqual({
    openedMs: durationMs,
    breaks: [{ before: 7500, at: 10_000, after: 12_500 }],
  });
  expect(look).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
});

it('rejects split times measured on the listing instead of the opened movie', async () => {
  const { read, archive, openVideo, release } = phone();
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs: clip.durationMs - 2 }), release });
  native.reviewTurns.mockResolvedValueOnce({ count: 0, durationMs: clip.durationMs });
  expect(await readTurns(archive, read(), new AbortController().signal)).toMatchObject({ breaks: 'failed' });
});

it.each([-51, 51])('rejects a %i ms difference without proof of slow motion', async (delta) => {
  const { read, archive, openVideo, release } = phone();
  openVideo.mockReturnValueOnce({
    opened: Promise.resolve({ ...opened, durationMs: clip.durationMs + delta }),
    release,
  });
  expect(await readTurns(archive, read(), new AbortController().signal)).toEqual({
    breaks: 'failed',
    issue: 'duration',
  });
  expect(native.reviewTurns).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
});

it.each([
  [new VideoLibraryError('cloud'), 'cloud'],
  [new VideoLibraryError('access'), 'access'],
  [new VideoLibraryError('unreadable'), 'open'],
  [new Error('cloud'), 'unknown'],
  [null, 'unreadable'],
] as const)('only reports a confirmed cloud miss and clears the reason on retry (%s)', async (error, reason) => {
  const { mount, read, openVideo, release } = phone();
  if (error) {
    openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(error), release }));
  } else {
    native.reviewOpenEnding.mockResolvedValueOnce({ unreadable: 1 });
  }
  native.reviewOpenEnding.mockResolvedValueOnce({});
  const { result } = mount([read(), { ...clip, id: 'another' }]);
  await act(async () => result.current?.start());
  expect(result.current?.skipReasons).toEqual(new Map([[clip.id, reason]]));
  expect(result.current?.checked).toBe(1);
  await act(async () => result.current?.start());
  expect(result.current?.skipReasons.size).toBe(0);
  expect(result.current?.checked).toBe(2);
  expect(native.reviewEnding).toHaveBeenCalledOnce();
});

it('checks an iCloud skip only on Check more, once per tap and only from the phone', async () => {
  const { archive, read, openVideo, release } = phone();
  const scan = createEndingScan();
  const retryCloud = new Set([clip.id]);
  const onlyInCloud = () => ({ opened: Promise.reject(new VideoLibraryError('cloud')), release });
  openVideo.mockImplementationOnce(onlyInCloud).mockImplementationOnce(onlyInCloud);
  native.reviewOpenEnding.mockResolvedValueOnce({});
  try {
    scan.look(archive, { clips: [read()] }, 'import');
    await scan.start('import', { isOwn: true });
    expect(scan.importView().checked.skipped.get(clip.id)).toBe('cloud');
    await scan.start('import', { isByItself: true });
    await scan.start('import', { retryCloud: new Set(['different']) });
    expect(openVideo).toHaveBeenCalledOnce();

    // Photos still hasn't kept it. The next automatic start must leave it alone.
    await scan.start('import', { retryCloud });
    await scan.start('import');
    expect(openVideo).toHaveBeenCalledTimes(2);
    expect(native.reviewOpenEnding).not.toHaveBeenCalled();

    await scan.start('import', { retryCloud });
    expect(scan.importView().checked.visited.has(clip.id)).toBe(true);
    await scan.start('import', { retryCloud });
    expect(native.reviewOpenEnding).toHaveBeenCalledExactlyOnceWith('reservation', opened.uri);
    expect(openVideo.mock.calls).toEqual(Array(3).fill([clip.id, { network: false, original: true }]));
    expect(release).toHaveBeenCalledTimes(3);
  } finally {
    scan.forget();
  }
});

it.each([
  { turn: 'earlier', quiet: true },
  { turn: 'same', quiet: true },
  { turn: 'earlier', quiet: false },
])('honours Check more after a cloud miss in the $turn turn (quiet: $quiet)', async ({ turn, quiet }) => {
  const { archive, read, openVideo, release } = phone();
  const scan = createEndingScan();
  openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(new VideoLibraryError('cloud')), release }));
  native.reviewOpenEnding.mockResolvedValueOnce({});
  try {
    if (turn === 'earlier') {
      scan.look(archive, { clips: [read()] }, 'import');
      await scan.start('import', { isOwn: true });
      expect(scan.importView().checked.skipped.get(clip.id)).toBe('cloud');
    }

    // readOwed can still be working while the wizard offers Check more.
    const other = { ...clip, id: 'other' };
    scan.look(archive, { clips: [read(), other], filed: new Set(quiet ? [other.id] : []) }, 'import');
    let tap: Promise<void> | undefined;
    let before: ScanNow | null = null;
    let afterTap: boolean | undefined;
    let card: ScanNow | null = null;
    const ended = vi.fn();
    native.reviewEnding.mockImplementationOnce(async () => {
      before = scanRun.now();
      tap = scan.start('import', { retryCloud: new Set([clip.id]) });
      afterTap = scan.state().run?.isQuiet;
      card = scanRun.now();
      return {};
    });
    const stopHearing = scanRun.onEnded(ended);
    try {
      await scan.start('import', { isByItself: true, isOwn: true });
      await tap;
    } finally {
      stopHearing();
    }
    expect(before).toEqual(quiet ? null : { checked: 1, total: 2, isByItself: true });
    expect(afterTap).toBe(false);
    expect(card).toEqual({ checked: 0, total: 2 });
    expect(ended).toHaveBeenLastCalledWith({ finished: true, checked: 2, likely: 0 });
    expect(scanRun.now()).toBeNull();
    expect(native.reviewEnding).toHaveBeenCalledOnce();
    expect(openVideo.mock.calls).toEqual(Array(2).fill([clip.id, { network: false, original: true }]));
    expect(native.reviewOpenEnding).toHaveBeenCalledOnce();
    expect(scan.importView().checked.visited).toEqual(new Set([other.id, clip.id]));
  } finally {
    scan.forget();
  }
});

it.each([false, true])(
  'waits for stored results before a quiet check gets a card on a tap (stopped: %s)',
  async (stop) => {
    const { archive, read, openVideo, release } = phone();
    const scan = createEndingScan();
    openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(new VideoLibraryError('cloud')), release }));
    const cards: (ScanNow | null)[] = [];
    const duringRead = async () => {
      cards.push(scanRun.now());
      return {};
    };
    native.reviewOpenEnding.mockImplementationOnce(duringRead);
    native.reviewEnding.mockImplementationOnce(duringRead);
    try {
      scan.look(archive, { clips: [read()] }, 'import');
      await scan.start('import', { isOwn: true });
      const filed = { ...clip, id: 'filed' };
      scan.look(archive, { clips: [read(), filed], filed: new Set([filed.id]) }, 'import');
      const checking = scan.start('import', { isByItself: true, isOwn: true });
      const tap = scan.start('import', { retryCloud: new Set([clip.id]) });
      const waiting = scan.state().run;
      const before = scanRun.now();
      if (stop) {
        scan.stop();
      }
      await Promise.all([checking, tap]);
      expect(before).toBeNull();
      expect(waiting).toMatchObject({ isQuiet: false, isOwn: false });
      expect(cards).toEqual(
        stop
          ? []
          : [
              { checked: 0, total: 2 },
              { checked: 1, total: 2 },
            ],
      );
      expect(scanRun.now()).toBeNull();
    } finally {
      scan.forget();
    }
  },
);

it.each(['access', 'answered', 'filed'])('leaves a %s video out of a cloud retry', async (reason) => {
  const { archive, read, openVideo, release } = phone();
  const scan = createEndingScan();
  const issue = reason === 'access' ? 'access' : 'cloud';
  openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(new VideoLibraryError(issue)), release }));
  try {
    scan.look(archive, { clips: [read()] }, 'import');
    await scan.start('import', { isOwn: true });
    expect(scan.importView().checked.skipped.get(clip.id)).toBe(issue);
    const clips = [reason === 'answered' ? { ...read(), outcome: 'send' as const } : read()];
    scan.look(archive, { clips, filed: new Set(reason === 'filed' ? [clip.id] : []) }, 'import');
    await scan.start('import', { retryCloud: new Set([clip.id]) });
    expect(openVideo).toHaveBeenCalledOnce();
  } finally {
    scan.forget();
  }
});
