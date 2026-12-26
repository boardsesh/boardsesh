// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import type { ReviewClip } from '../review';
import { acceptedReadings, readClips } from '../review-groups';
import type { Archive } from '../use-archive';
import { reviewEnding, useEndingScan } from '../use-ending-scan';

const scan = vi.hoisted(() => vi.fn<() => Promise<EndingReading>>());
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({
  attemptStorage: { reserveEnding: () => 'token', cancelEnding: vi.fn(), reviewEnding: scan },
}));
afterEach(() => {
  cleanup();
  scan.mockReset();
});

const archive = { current: () => true, key: 'owner', uri: () => 'file:///movie.mp4' } as unknown as Archive;
const clip: ReviewClip = {
  id: 'long',
  filmedMs: null,
  durationMs: 420_000,
  addedAt: 1,
  width: 540,
  height: 960,
  bytes: 1000,
  project: {
    boardName: 'kilter',
    layoutId: 8,
    climbUuid: 'a',
    climbName: 'Slab',
    angle: 40,
    isMirror: false,
    tickUuid: null,
    sessionId: null,
  },
  outcome: null,
};
const earlier = { trimStartMs: 191_000, trimReleaseMs: 212_125, trimEndMs: 214_625 };
const trim = { startMs: earlier.trimStartMs, endMs: earlier.trimEndMs };
const manual = { priority: 'check', needsConfirmation: true };

it.each(['send', 'try'] as const)(
  'requires a tap despite a logged %s, even after accepting the earlier cut',
  async (outcome) => {
    const logs = new Map([[clip.id, { source: 'log', outcome } as const]]);
    scan.mockResolvedValueOnce(earlier);
    const { result, rerender } = renderHook((clips: ReviewClip[]) => useEndingScan(archive, clips, true, logs), {
      initialProps: [clip],
    });
    expect(result.current?.defaults).toEqual(logs);
    await act(async () => result.current?.start());
    expect(result.current?.hints.get(clip.id)).toEqual({ ...manual, loop: [208.625, 213.625], trim });
    expect(result.current?.likely).toEqual([]);
    expect(result.current?.uncertain).toBe(clip);
    expect(result.current?.defaults.size).toBe(0);
    expect(result.current?.trims?.selected.size).toBe(0);
    act(() => result.current?.trims?.apply());
    expect(result.current?.trims?.selected.get(clip.id)).toEqual(trim);
    const toSave = (clips: ReviewClip[]) =>
      acceptedReadings(readClips(clips, new Map(), result.current!.defaults), result.current?.trims?.selected);
    expect(toSave([clip]).size).toBe(0);
    const answered = [{ ...clip, outcome }];
    rerender(answered);
    expect(toSave(answered).get(clip.id)).toEqual({ project: clip.project, outcome, trim });
  },
);

it('uses the same duration, minimum saving and minimum kept length as a ranked cut', () => {
  const atStart = { trimStartMs: 0, trimReleaseMs: 1_250, trimEndMs: 3_000 };
  expect(reviewEnding(atStart, clip.durationMs)).toEqual({
    ...manual,
    loop: [0, 5],
    trim: { startMs: 0, endMs: 3_000 },
  });
  const rounded = { ...earlier, trimStartMs: 999, trimEndMs: clip.durationMs + 1 };
  expect(reviewEnding(rounded, clip.durationMs)?.trim).toEqual({ startMs: 999, endMs: clip.durationMs });
  expect(reviewEnding({ ...rounded, trimStartMs: 998 }, clip.durationMs)).toEqual(manual);
  expect(reviewEnding(earlier, Number.NaN)).toEqual(manual);
});

it('rejects missing, mixed or malformed earlier boundaries without accepting a log default', async () => {
  const invalid: EndingReading[] = [
    { trimReleaseMs: earlier.trimReleaseMs },
    { trimStartMs: earlier.trimStartMs, trimEndMs: earlier.trimEndMs },
    { ...earlier, trimStartMs: -1 },
    { ...earlier, trimEndMs: clip.durationMs + 2 },
    { ...earlier, trimEndMs: Number.POSITIVE_INFINITY },
    { ...earlier, trimReleaseMs: earlier.trimStartMs },
    { ...earlier, trimReleaseMs: earlier.trimEndMs },
    { ...earlier, trimReleaseMs: 199_000.5 },
    { ...earlier, trimReleaseMs: Number.NaN },
    { ...earlier, trimStartMs: 211_626 },
    { ...earlier, anchorMs: 200_000, rank: 0.99 },
    { ...earlier, rank: 0.99 },
    { ...earlier, mirrorSupport: 1 },
    { ...earlier, reviewOnlyStartMs: 199_000 },
    { ...earlier, unavailable: 1 },
  ];
  for (const reading of invalid) {
    expect(reviewEnding(reading, clip.durationMs)).toEqual(manual);
  }
  const logs = new Map([[clip.id, { outcome: 'try', source: 'log' } as const]]);
  scan.mockResolvedValueOnce({ ...earlier, rank: 0.99 });
  const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
  await act(async () => result.current?.start());
  expect(result.current?.defaults.size).toBe(0);
  expect(result.current?.trims).toBeUndefined();
});

it('retains a previous bystander warning on retry even if an earlier trim was found', async () => {
  const logs = new Map([[clip.id, { outcome: 'send', source: 'log' } as const]]);
  scan.mockResolvedValueOnce({ reviewOnlyInterrupted: 1, unavailable: 1 }).mockResolvedValueOnce(earlier);
  const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
  await act(async () => result.current?.start());
  expect(result.current?.interrupted).toBe(true);
  await act(async () => result.current?.start());
  expect(result.current?.checked).toBe(1);
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.defaults.size).toBe(0);
  expect(result.current?.trims).toBeUndefined();
});

it('keeps one original through a later batch, even with identical times on every clip', async () => {
  scan.mockResolvedValue(earlier);
  const clips = [
    { ...clip, id: 'a' },
    { ...clip, id: 'b' },
  ];
  const { result, rerender } = renderHook((list: ReviewClip[]) => useEndingScan(archive, list, true), {
    initialProps: clips,
  });
  await act(async () => result.current?.start());
  const first = result.current?.trims;
  act(() => first?.apply());
  act(() => result.current?.trims?.choose('b', false));
  act(() => first?.apply());
  expect([...result.current!.trims!.selected.keys()]).toEqual(['a']);
  expect(result.current?.trims?.remaining).toBe(0);
  rerender([
    { ...clip, id: 'a', outcome: 'try' },
    { ...clip, id: 'b', outcome: 'send' },
    { ...clip, id: 'c' },
  ]);
  await act(async () => result.current?.start());
  expect(result.current?.trims?.remaining).toBe(1);
  act(() => result.current?.trims?.apply());
  expect([...result.current!.trims!.selected.keys()]).toEqual(['a', 'c']);
  act(() => result.current?.trims?.clear());
  expect(result.current?.trims?.remaining).toBe(2);
  act(() => result.current?.trims?.apply());
  expect(result.current?.trims?.selected.has('b')).toBe(false);
  act(() => result.current?.trims?.choose('b', true));
  expect(result.current?.trims?.selected.size).toBe(3);
});

it('keeps the sole video uncut when applying new suggestions after another import', async () => {
  scan.mockResolvedValue(earlier);
  const { result, rerender } = renderHook((list: ReviewClip[]) => useEndingScan(archive, list, true), {
    initialProps: [{ ...clip, id: 'a' }],
  });
  await act(async () => result.current?.start());
  act(() => result.current?.trims?.choose('a', true));
  act(() => result.current?.trims?.choose('a', false));
  rerender([
    { ...clip, id: 'a' },
    { ...clip, id: 'b' },
  ]);
  await act(async () => result.current?.start());
  act(() => result.current?.trims?.apply());
  expect([...result.current!.trims!.selected.keys()]).toEqual(['b']);
});
