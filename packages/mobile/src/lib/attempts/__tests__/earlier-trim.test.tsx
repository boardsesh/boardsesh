// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import { endingScan } from '../ending-scan-engine';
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
  endingScan.forget();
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
const supported = { ...earlier, earlierSupport: 1 } as const;
const trim = { startMs: earlier.trimStartMs, endMs: earlier.trimEndMs };
const manual = { priority: 'check', needsConfirmation: true };

const opening = { setupStartMs: 13_500, setupDurationMs: clip.durationMs - 1 };
const kept = { startMs: opening.setupStartMs, endMs: clip.durationMs };

it('offers a still opening without inventing an ending or applying the cut', async () => {
  scan.mockResolvedValueOnce(opening);
  const { result } = renderHook(() => useEndingScan(archive, [clip], true));
  await act(async () => result.current?.start());
  expect(result.current?.hints.size).toBe(0);
  expect(result.current?.defaults.size).toBe(0);
  expect(result.current?.trims?.offered.get(clip.id)).toEqual(kept);
  expect(result.current?.trims?.selected.size).toBe(0);
  act(() => result.current?.trims?.apply());
  expect(result.current?.trims?.selected.get(clip.id)).toEqual(kept);
  act(() => result.current?.trims?.choose(clip.id, false));
  act(() => result.current?.trims?.apply());
  expect(result.current?.trims?.selected.size).toBe(0);
});

it.each(['try', 'send'] as const)('leaves the weak replay and logged %s decision unchanged', async (outcome) => {
  const logs = new Map([[clip.id, { source: 'log', outcome } as const]]);
  scan.mockResolvedValueOnce({ ...opening, anchorMs: 410_000, rank: 0.2 });
  const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([406.5, 411.5]);
  expect(result.current?.defaults.get(clip.id)?.outcome).toBe(outcome);
  act(() => result.current?.trims?.choose(clip.id, true));
  const answers = readClips([clip], new Map(), result.current!.defaults);
  const saved = acceptedReadings(answers, result.current?.trims?.selected);
  expect(saved.get(clip.id)).toMatchObject({ outcome, trim: kept });
});

it('withholds invalid, interrupted or conflicting opening cuts', async () => {
  const invalid: EndingReading[] = [
    { setupStartMs: 1_000 },
    { setupDurationMs: clip.durationMs },
    { ...opening, setupDurationMs: clip.durationMs + 2 },
    { ...opening, setupStartMs: 999 },
    { ...opening, setupStartMs: 1_001.5 },
    { ...opening, setupStartMs: Number.NaN },
    { ...opening, setupStartMs: clip.durationMs - 20_000 },
    { ...opening, reviewOnlyCrowded: 1 },
    { ...opening, ...earlier },
    { ...opening, anchorMs: 410_000, rank: 0.2, trimStartMs: 1_000, trimEndMs: 415_000 },
    { ...opening, anchorMs: 100_000 },
    { ...opening, rank: 0.2 },
    { ...opening, rank: 0.8, anchorMs: 410_000 },
    { ...opening, unavailable: 1 },
  ];
  const batch = invalid.map((reading, index) => {
    scan.mockResolvedValueOnce(reading);
    return { ...clip, id: String(index) };
  });
  const { result } = renderHook(() => useEndingScan(archive, batch, true));
  await act(async () => result.current?.start());
  expect(scan).toHaveBeenCalledTimes(invalid.length);
  expect(result.current?.trims).toBeUndefined();
});

it('keeps the opening and a finish reminder when the scanner found only an empty tail', async () => {
  const logs = new Map([[clip.id, { source: 'log', outcome: 'send' } as const]]);
  scan.mockResolvedValueOnce({ trimStartMs: 0, trimReleaseMs: 25_000, trimEndMs: 27_000 });
  const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
  await act(async () => result.current?.start());
  const cut = { startMs: 0, endMs: 27_000 };
  expect(result.current?.hints.get(clip.id)).toEqual({ ...manual, loop: [21.5, 26.5], trim: cut });
  const save = () => {
    const { defaults, hints, trims } = result.current!;
    return acceptedReadings(readClips([clip], new Map(), defaults, hints), trims?.selected).get(clip.id);
  };
  const untouched = { project: clip.project, outcome: 'send', checkFinishBeforePost: true };
  expect(save()).toEqual(untouched);
  act(() => result.current?.trims?.choose(clip.id, true));
  expect(save()).toEqual({ ...untouched, trim: cut });
});

it.each(['send', 'try'] as const)(
  'keeps a logged send and asks about an attempt on an uncertain earlier cut, with a logged %s',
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
    expect(result.current?.defaults.has(clip.id)).toBe(outcome === 'send');
    expect(result.current?.trims?.selected.size).toBe(0);
    act(() => result.current?.trims?.apply());
    expect(result.current?.trims?.selected.get(clip.id)).toEqual(trim);
    const toSave = (clips: ReviewClip[]) =>
      acceptedReadings(readClips(clips, new Map(), result.current!.defaults), result.current?.trims?.selected);
    expect(toSave([clip]).get(clip.id)?.outcome).toBe(outcome === 'send' ? 'send' : undefined);
    const answered = [{ ...clip, outcome }];
    rerender(answered);
    expect(toSave(answered).get(clip.id)).toEqual({ project: clip.project, outcome, trim });
  },
);

it.each(['send', 'try', 'absent'] as const)(
  'points at an earlier finish with a %s log, without adding an answer or edit',
  async (outcome) => {
    const logs = outcome === 'absent' ? undefined : new Map([[clip.id, { source: 'log', outcome } as const]]);
    scan.mockResolvedValueOnce(supported);
    const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
    await act(async () => result.current?.start());
    const conflict = outcome === 'try';
    expect(result.current?.hints.get(clip.id)).toMatchObject({
      priority: conflict ? 'check' : 'possible',
      needsConfirmation: true,
      loop: [208.625, 213.625],
      trim,
    });
    // A logged send already has its answer. Only the one without a log is a question.
    expect(result.current?.likely).toEqual(outcome === 'absent' ? [clip] : []);
    expect(result.current?.defaults.size).toBe(outcome === 'send' ? 1 : 0);
    expect(result.current?.trims?.selected.size).toBe(0);
    act(() => result.current?.trims?.apply());
    expect(result.current?.trims?.selected.get(clip.id)).toEqual(trim);
    expect(
      acceptedReadings(readClips([clip], new Map(), result.current!.defaults), result.current?.trims?.selected).size,
    ).toBe(outcome === 'send' ? 1 : 0);
  },
);

it.each([1_999, 3_250])('accepts native rounding at %i ms of landing padding', (padding) => {
  const trimReleaseMs = clip.durationMs - 16_498;
  const trimStartMs = trimReleaseMs - 4_500;
  const trimEndMs = trimReleaseMs + padding;
  const reading = { ...supported, trimReleaseMs, trimStartMs, trimEndMs };
  expect(reviewEnding(reading, clip.durationMs)?.priority).toBe('possible');
  expect(reviewEnding(reading, clip.durationMs - 1)).toEqual(manual);
  expect(reviewEnding({ ...reading, trimStartMs: trimStartMs + 1 }, clip.durationMs)).toEqual(manual);
});

it('can keep the original start when the climb begins immediately', () => {
  const fromStart = { ...supported, trimStartMs: 0, trimReleaseMs: 2_500, trimEndMs: 4_500 };
  expect(reviewEnding(fromStart, clip.durationMs)?.priority).toBe('possible');
  expect(reviewEnding({ ...fromStart, trimReleaseMs: 2_499 }, clip.durationMs)).toEqual(manual);
});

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
    { earlierSupport: 1 },
    { ...supported, earlierSupport: undefined },
    { ...supported, earlierSupport: 0 as 1 },
    { ...supported, trimEndMs: earlier.trimReleaseMs },
    { ...supported, trimEndMs: earlier.trimReleaseMs + 1_998 },
    { ...supported, trimEndMs: earlier.trimReleaseMs + 3_251 },
    { ...supported, trimReleaseMs: earlier.trimStartMs + 1 },
    { ...supported, trimReleaseMs: 417_000, trimEndMs: 419_000 },
    { ...supported, anchorMs: 300_000 },
    { ...supported, rank: 0.99 },
    { earlierSupport: 1, anchorMs: 300_000, rank: 0.99 },
    { ...supported, mirrorSupport: 1 },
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

it('retains a previous bystander warning beside a logged send on retry even if an earlier trim was found', async () => {
  const logs = new Map([[clip.id, { outcome: 'send', source: 'log' } as const]]);
  scan.mockResolvedValueOnce({ reviewOnlyInterrupted: 1, unavailable: 1 }).mockResolvedValueOnce(supported);
  const { result } = renderHook(() => useEndingScan(archive, [clip], true, logs));
  await act(async () => result.current?.start());
  expect(result.current?.interrupted).toBe(true);
  await act(async () => result.current?.start());
  expect(result.current?.checked).toBe(1);
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.defaults).toEqual(logs);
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
