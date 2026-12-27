// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { VideoLibraryError } from '../../../../modules/video-intake/src/library-contract';
import { readTurns } from '../read-ending';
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

it('still rejects a 2 ms difference when splitting tries', async () => {
  const { read, archive, openVideo, release } = phone();
  openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs: clip.durationMs + 2 }), release });
  expect(await readTurns(archive, read(), new AbortController().signal)).toBeUndefined();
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
