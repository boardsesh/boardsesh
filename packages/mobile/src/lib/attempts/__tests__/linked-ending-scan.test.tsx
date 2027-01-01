// @vitest-environment jsdom
import { act, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import type { ReviewClip } from '../review';
import { acceptedReadings, readClips } from '../review-groups';
import { renderScan, reviewOf } from './scan-driver';
import { readTurns } from '../read-ending';
import { clip, opened, phone } from './ending-phone';
import { versionText } from './linked-phone';

const native = vi.hoisted(() => ({
  endingNeedsCooling: vi.fn(() => false),
  reserveEnding: vi.fn(() => 'reservation'),
  cancelEnding: vi.fn(),
  reviewOpenEnding: vi.fn<() => Promise<EndingReading>>(),
  reviewEnding: vi.fn<() => Promise<EndingReading>>(),
  reviewTurns: vi.fn<() => Promise<Record<string, number>>>(),
}));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const earlier = { trimStartMs: 191_000, trimReleaseMs: 212_125, trimEndMs: 214_625 };
const trim = { startMs: earlier.trimStartMs, endMs: earlier.trimEndMs };
const manual = { priority: 'check', needsConfirmation: true };

it.each([undefined, 'scan'])('drops a turn scan stopped during final verification (%s)', async (handle) => {
  const { archive, read, openVideo, release, look } = phone(handle);
  const stop = new AbortController();
  native.reviewTurns.mockResolvedValueOnce({ count: 0, durationMs: clip.durationMs });
  look.mockImplementationOnce(async () => {
    stop.abort();
    return new Set([clip.id]);
  });
  expect(await readTurns(archive, read(), stop.signal)).toBeUndefined();
  expect(openVideo).toHaveBeenCalledWith(clip.id, { network: false, original: true });
  expect(native.reviewTurns).toHaveBeenCalledWith('reservation', 'account', clip.id, handle ?? opened.uri);
  expect(release).toHaveBeenCalledTimes(1);
});

it('keeps turn timings local to the exact archive movie or current library edit', async () => {
  const { archive, read, row, release, openVideo } = phone();
  const { signal } = new AbortController();
  native.reviewTurns.mockResolvedValue({ count: 0, durationMs: clip.durationMs });
  expect(await readTurns(archive, clip, signal)).toEqual({ breaks: [] });
  expect(native.reviewTurns).toHaveBeenCalledWith('reservation', 'account', clip.id, null);
  expect(openVideo).not.toHaveBeenCalled();
  const linked = read();
  row.libraryLink = 'replacement';
  expect(await readTurns(archive, linked, signal)).toBeUndefined();
  expect(release).toHaveBeenCalledTimes(1);
});

it.each(['try', 'send'] as const)(
  'flags a crowded finish, keeping a logged send and asking about an attempt, with a logged %s',
  async (outcome) => {
    const { mount, read, release } = phone();
    const linked = read();
    const next = { ...clip, id: 'next' };
    native.reviewOpenEnding.mockResolvedValueOnce({ reviewOnlyCrowded: 1 });
    native.reviewEnding.mockResolvedValueOnce(earlier);
    const { result, rerender } = mount([linked, next], outcome);
    expect(result.current?.defaults.get(clip.id)?.outcome).toBe(outcome);
    await act(async () => result.current?.start());
    expect(release).toHaveBeenCalledOnce();
    expect(result.current).toMatchObject({ checked: 2, interrupted: false, likely: [], skipped: 0 });
    expect(result.current?.hints.get(clip.id)).toEqual(manual);
    expect(result.current?.trims?.offered).toEqual(new Map([[next.id, trim]]));
    const ready = (items: ReviewClip[]) =>
      acceptedReadings(readClips(items, new Map(), result.current!.defaults), result.current?.trims?.selected);
    expect(ready([linked]).get(clip.id)?.outcome).toBe(outcome === 'send' ? 'send' : undefined);
    const answered = { ...linked, outcome: outcome === 'try' ? ('send' as const) : ('try' as const) };
    rerender([answered, next]);
    expect(ready([answered]).get(clip.id)).toEqual({ project: linked.project, outcome: answered.outcome });
  },
);

it('keeps a crowded warning through a failed Photos verification and a retry on the same edit', async () => {
  const { mount, read, look } = phone();
  native.reviewOpenEnding.mockResolvedValueOnce({ reviewOnlyCrowded: 1 }).mockResolvedValueOnce(earlier);
  look.mockResolvedValueOnce(new Set());
  const { result } = mount([read()], 'try');
  await act(async () => result.current?.start());
  expect(result.current?.skipped).toBe(1);
  expect(result.current?.defaults.size).toBe(0);
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.trims).toBeUndefined();
  expect(result.current?.defaults.size).toBe(0);
});

it('pauses before opening Photos, then resumes at that video without losing a completed cut', async () => {
  const { mount, read, openVideo, release } = phone();
  const first = { ...clip, id: 'before' };
  const last = { ...clip, id: 'after' };
  native.reviewEnding.mockResolvedValueOnce(earlier).mockResolvedValueOnce({});
  native.reviewOpenEnding.mockResolvedValueOnce(earlier);
  native.endingNeedsCooling.mockReturnValueOnce(false).mockReturnValueOnce(true);
  const { result } = mount([first, read(), last]);
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, total: 3, skipped: 0, interrupted: true, cooling: true });
  expect(openVideo).not.toHaveBeenCalled();
  expect(native.reviewEnding).toHaveBeenCalledOnce();
  act(() => result.current?.trims?.apply());
  await act(async () => result.current?.start());
  expect(openVideo).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledOnce();
  expect(native.reviewEnding.mock.calls.map((args) => args.at(-1))).toEqual(['before', 'after']);
  expect(result.current).toMatchObject({ checked: 3, interrupted: false, cooling: false });
  expect(result.current?.trims?.selected).toEqual(new Map([[first.id, trim]]));
  expect(result.current?.trims?.remaining).toBe(1);
});

it('releases Photos during a thermal pause and keeps the bystander warning on retry', async () => {
  const { mount, release } = phone();
  native.reviewOpenEnding
    .mockResolvedValueOnce({ cooling: 1, unavailable: 1, reviewOnlyInterrupted: 1 })
    .mockResolvedValueOnce({ rank: 0.92, anchorMs: 8_000 });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 0, interrupted: true, cooling: true });
  expect(result.current?.defaults.size).toBe(1);
  expect(release).toHaveBeenCalledOnce();
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, cooling: false, likely: [] });
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.defaults.size).toBe(1);
  expect(release).toHaveBeenCalledTimes(2);
});

it('keeps the verified movie length while a logged send waits for a cooler phone', async () => {
  const { mount, openVideo, read, release, row } = phone();
  const normal = { ...opened, durationMs: 60_000, slowMotionDurationMs: clip.durationMs };
  openVideo.mockReturnValue({ opened: Promise.resolve(normal), release });
  native.reviewOpenEnding.mockResolvedValueOnce({ unavailable: 1, cooling: 1 });
  const { result, rerender } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.playbackLengths?.get(clip.id)).toBe(60_000);
  native.endingNeedsCooling.mockReturnValueOnce(true);
  await act(async () => result.current?.start());
  expect(result.current?.playbackLengths?.get(clip.id)).toBe(60_000);
  expect(result.current).toMatchObject({ checked: 0, interrupted: true, cooling: true });
  row.libraryLink = 'replacement';
  rerender([read()]);
  expect(result.current?.playbackLengths).toBeUndefined();
});

it.each(['try', 'send'] as const)('keeps a verified replay on a hot retry with a logged %s', async (outcome) => {
  const { mount, openVideo, read } = phone();
  native.reviewOpenEnding.mockResolvedValueOnce({ rank: 0.65, anchorMs: 9000, unavailable: 1, cooling: 1 });
  const { result } = mount([read()], outcome);
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([5.5, 10.5]);
  expect(result.current?.defaults.has(clip.id)).toBe(outcome === 'send');
  native.endingNeedsCooling.mockReturnValueOnce(true);
  await act(async () => result.current?.start());
  expect(openVideo).toHaveBeenCalledOnce();
  expect(result.current).toMatchObject({ checked: 0, interrupted: true, cooling: true });
  expect(result.current?.hints.get(clip.id)?.loop).toEqual([5.5, 10.5]);
  expect(result.current?.defaults.has(clip.id)).toBe(outcome === 'send');
});

it.each([
  { rank: undefined, outcome: 'try', priority: 'check' },
  { rank: 0.1, outcome: 'try', priority: 'check' },
  { rank: 0.9, outcome: 'send', priority: 'possible' },
] as const)('keeps a hand match manual through a retry with rank $rank', async ({ rank, outcome, priority }) => {
  const { mount, read } = phone();
  native.reviewOpenEnding
    .mockResolvedValueOnce({ rank: 0.28, matchReview: 0, anchorMs: 9000, unavailable: 1 })
    .mockResolvedValueOnce({ anchorMs: 7000, rank });
  const { result } = mount([read()], outcome);
  await act(async () => result.current?.start());
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, interrupted: false });
  expect(result.current?.defaults.has(clip.id)).toBe(outcome === 'send');
  expect(result.current?.hints.get(clip.id)).toMatchObject({ priority, needsConfirmation: true, loop: [3.5, 8.5] });
});

it('keeps a hand match visible without a log when the retry returns a borderline replay', async () => {
  const { archive, read } = phone();
  const clips = [read()];
  native.reviewOpenEnding
    .mockResolvedValueOnce({ rank: 0.28, matchReview: 0, anchorMs: 9000, unavailable: 1 })
    .mockResolvedValueOnce({ rank: 0.4, anchorMs: 7000 });
  const { result } = renderScan(() => reviewOf(archive, clips, true));
  await act(async () => result.current?.start());
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)).toMatchObject({ ...manual, loop: [3.5, 8.5] });
});

it('discards a selected opening trim on a same-duration Photos replacement', async () => {
  const { mount, row, read } = phone();
  native.reviewOpenEnding.mockResolvedValueOnce({ setupStartMs: 12_000, setupDurationMs: clip.durationMs });
  const { result, rerender } = mount();
  await act(async () => result.current?.start());
  act(() => result.current?.trims?.apply());
  expect(result.current?.trims?.selected.get(clip.id)).toEqual({ startMs: 12_000, endMs: clip.durationMs });
  row.libraryLink = 'replacement';
  rerender([read()]);
  expect(result.current?.trims).toBeUndefined();
});

it('drops an earlier possible send when the linked video changes', async () => {
  const { mount, row, read } = phone();
  native.reviewOpenEnding.mockResolvedValueOnce({ ...earlier, earlierSupport: 1 });
  const { result, rerender } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.priority).toBe('possible');
  expect(result.current?.defaults.size).toBe(1);
  act(() => result.current?.trims?.apply());
  row.libraryLink = 'replacement';
  rerender([read()]);
  expect(result.current?.hints.size).toBe(0);
  expect(result.current?.likely).toEqual([]);
  expect(result.current?.trims).toBeUndefined();
});

it.each([undefined, 'scan'])(
  'holds the opening through review and saves only the accepted edit (%s)',
  async (handle) => {
    const { mount, read, openVideo, release, uri, row } = phone(handle);
    native.reviewOpenEnding.mockImplementationOnce(async () => {
      expect(release).not.toHaveBeenCalled();
      return earlier;
    });
    const { result, rerender } = mount();
    expect(openVideo).not.toHaveBeenCalled();
    await act(async () => result.current?.start());
    expect(openVideo).toHaveBeenCalledWith(clip.id, { network: false, original: true });
    expect(native.reviewOpenEnding).toHaveBeenCalledWith('reservation', handle ?? opened.uri);
    expect(release).toHaveBeenCalledOnce();
    expect(uri).not.toHaveBeenCalled();
    expect(result.current?.hints.get(clip.id)).toMatchObject({ ...manual, trim });
    act(() => result.current?.trims?.apply());
    const answered = [{ ...read(), outcome: 'try' as const }];
    rerender(answered);
    const saved = acceptedReadings(readClips(answered, new Map(), new Map()), result.current?.trims?.selected);
    expect(saved.get(clip.id)).toMatchObject({ trim, trimRevision: read().sourceRevision });
    row.libraryLink = 'replacement';
    rerender([read()]);
    expect(result.current?.trims).toBeUndefined();
    expect(result.current?.hints.size).toBe(0);
    expect(result.current?.checked).toBe(0);
  },
);

it.each(['Photos', 'archive'])(
  'skips an unreadable %s clip until a completed retry or a manual answer',
  async (source) => {
    const { mount, read, release } = phone();
    const failed = source === 'Photos' ? read() : clip;
    const next = { ...clip, id: 'next' };
    const scanner = source === 'Photos' ? native.reviewOpenEnding : native.reviewEnding;
    scanner.mockResolvedValueOnce({ unreadable: 1 });
    native.reviewEnding.mockResolvedValueOnce({ rank: 0.91, anchorMs: 8000 });
    const { result, rerender } = mount([failed, next], 'try');
    const accepted = (item: ReviewClip) => acceptedReadings(readClips([item], new Map(), result.current!.defaults));
    expect(accepted(failed).size).toBe(1);
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 1, skipped: 1, total: 2, likely: [next], interrupted: false });
    expect(result.current?.hints.has(clip.id)).toBe(false);
    expect(accepted(failed).size).toBe(0);
    expect(release).toHaveBeenCalledTimes(source === 'Photos' ? 1 : 0);
    const answered = { ...failed, outcome: 'send' as const };
    rerender([answered, next]);
    expect(accepted(answered).get(clip.id)?.outcome).toBe('send');
    rerender([failed, next]);
    native.endingNeedsCooling.mockReturnValueOnce(true);
    await act(async () => result.current?.start());
    expect(result.current?.cooling).toBe(true);
    expect(accepted(failed).size).toBe(0);
    scanner.mockResolvedValueOnce({ unavailable: 1 }).mockResolvedValueOnce({});
    await act(async () => result.current?.start());
    expect(result.current?.interrupted).toBe(true);
    expect(accepted(failed).size).toBe(0);
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 2, skipped: 0, likely: [next] });
    expect(accepted(failed).get(clip.id)?.outcome).toBe('try');
    expect(native.reviewEnding).toHaveBeenCalledTimes(source === 'Photos' ? 1 : 4);
  },
);

it.each(['Vision', 'cooling during the scan', 'cooling before opening Photos'])(
  'asks to check a logged send when %s stops the first pass before a score',
  async (pause) => {
    const { mount, read } = phone();
    const linked = read();
    if (pause === 'cooling before opening Photos') {
      native.endingNeedsCooling.mockReturnValueOnce(true);
    } else {
      native.reviewOpenEnding.mockResolvedValueOnce(
        pause === 'Vision' ? { unavailable: 1 } : { unavailable: 1, cooling: 1 },
      );
    }
    native.reviewOpenEnding.mockResolvedValueOnce({ anchorMs: 8000, rank: 0.92 });
    const { result, rerender } = mount([linked]);
    const saved = (item: ReviewClip) => {
      const { defaults, hints } = result.current!;
      return acceptedReadings(readClips([item], new Map(), defaults, hints)).get(item.id);
    };
    const send = { project: linked.project, outcome: 'send' };
    expect(saved(linked)).toEqual(send);
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 0, interrupted: true, skipped: 0, cooling: pause !== 'Vision' });
    expect(saved(linked)).toEqual({ ...send, checkFinishBeforePost: true });
    expect(result.current?.hints.get(linked.id)).toEqual({ priority: 'check' });
    expect(result.current?.trims).toBeUndefined();

    const answered = { ...linked, outcome: 'send' as const };
    rerender([answered]);
    expect(saved(answered)).toEqual(send);
    rerender([linked]);
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 1, interrupted: false });
    expect(saved(linked)).toEqual(send);
  },
);

it.each([true, false])('checks the Photos version even when Vision pauses (same edit: %s)', async (sameEdit) => {
  const { mount, read, look } = phone();
  if (!sameEdit) {
    look.mockResolvedValueOnce(new Set());
  }
  native.reviewOpenEnding.mockResolvedValueOnce({ unavailable: 1 }).mockResolvedValueOnce({});
  const { result } = mount([read()], 'try');
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ interrupted: true, checked: 0 });
  expect(result.current?.defaults.has(clip.id)).toBe(sameEdit);
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ interrupted: false, checked: 1 });
  expect(result.current?.defaults.get(clip.id)?.outcome).toBe('try');
});

it('skips iCloud without a download and retries only that video after it becomes local', async () => {
  const { mount, read, openVideo, release } = phone();
  openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(new Error('cloud')), release }));
  native.reviewEnding.mockResolvedValue({ rank: 0.9, anchorMs: 12_000 });
  native.reviewOpenEnding.mockResolvedValue(earlier);
  const { result } = mount([read(), { ...clip, id: 'ours' }]);
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, skipped: 1, total: 2, running: false });
  expect(result.current?.likely.map(({ id }) => id)).toEqual(['ours']);
  expect(native.reviewOpenEnding).not.toHaveBeenCalled();
  expect(release).toHaveBeenCalledOnce();
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 2, skipped: 0 });
  expect(native.reviewEnding).toHaveBeenCalledOnce();
  expect(native.reviewOpenEnding).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledTimes(2);
});

it.each(['opening', 'scanning', 'reopening'])('cancels a linked video while %s', async (phase) => {
  const { mount, release, openVideo } = phone(phase === 'reopening' ? 'scan' : undefined);
  const opening = Promise.withResolvers<typeof opened>();
  const reading = Promise.withResolvers<EndingReading>();
  if (phase === 'opening') {
    openVideo.mockReturnValueOnce({ opened: opening.promise, release });
  }
  native.reviewOpenEnding.mockReturnValueOnce(reading.promise);
  const { result } = mount();
  let job: Promise<void> | undefined;
  await act(async () => {
    job = result.current?.start();
  });
  act(() => result.current?.stop());
  if (phase === 'opening') {
    expect(release).toHaveBeenCalledOnce();
    expect(native.reserveEnding).not.toHaveBeenCalled();
  } else {
    expect(release).toHaveBeenCalledTimes(phase === 'reopening' ? 1 : 0);
    expect(native.cancelEnding).toHaveBeenCalledWith('reservation');
  }
  await act(async () => {
    opening.resolve(opened);
    reading.resolve(earlier);
    await job;
  });
  expect(release).toHaveBeenCalledOnce();
  expect(result.current).toMatchObject({ checked: 0, running: false, trims: undefined });
});

it.each(['edit', 'replacement', 'changed account', 'duration'])('discards a late reading after %s', async (change) => {
  const { mount, openVideo, current, row, release } = phone();
  if (change === 'duration') {
    openVideo.mockReturnValueOnce({ opened: Promise.resolve({ ...opened, durationMs: 12_000 }), release });
  }
  native.reviewOpenEnding.mockImplementationOnce(async () => {
    if (change === 'edit') {
      row.version = versionText({ edited: true, editedAtMs: 10 });
    }
    if (change === 'replacement') {
      row.libraryLink = 'other';
    }
    if (change === 'changed account') {
      current.mockReturnValue(false);
    }
    return earlier;
  });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.trims).toBeUndefined();
  expect(result.current?.hints.get(clip.id)?.loop).toBeUndefined();
  expect(result.current?.checked ?? 0).toBe(0);
  expect(release).toHaveBeenCalledOnce();
});

it('keeps a second-person warning through failed Photos verification and a retry', async () => {
  const { mount, look } = phone();
  look.mockRejectedValueOnce(new Error('unreadable'));
  native.reviewOpenEnding
    .mockResolvedValueOnce({ unavailable: 1, reviewOnlyInterrupted: 1 })
    .mockResolvedValueOnce({ rank: 0.9, anchorMs: 8000, trimStartMs: 1000, trimEndMs: 12000 });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current?.interrupted).toBe(true);
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.defaults.size).toBe(1);
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)).toEqual(manual);
  expect(result.current?.trims).toBeUndefined();
  expect(result.current?.defaults.size).toBe(1);
});

it('drops a provisional loop if the retry cannot open its source', async () => {
  const { mount, read, openVideo, release } = phone();
  native.reviewOpenEnding.mockResolvedValueOnce({ unavailable: 1, rank: 0.6, anchorMs: 9000 });
  native.reviewEnding.mockResolvedValueOnce({ anchorMs: 5000 });
  const { result } = mount([read(), { ...clip, id: 'other' }]);
  await act(async () => result.current?.start());
  expect(result.current?.hints.get(clip.id)?.loop).toBeDefined();
  openVideo.mockImplementationOnce(() => ({ opened: Promise.reject(new Error('cloud')), release }));
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 1, skipped: 1 });
  expect(result.current?.hints.get(clip.id)?.loop).toBeUndefined();
  expect(result.current?.hints.get('other')?.loop).toBeDefined();
  expect(result.current?.uncertain).toBeUndefined();
  const { defaults, hints } = result.current!;
  const saved = acceptedReadings(readClips([read()], new Map(), defaults, hints));
  expect(saved.get(clip.id)).toMatchObject({ outcome: 'send', checkFinishBeforePost: true });
  native.reviewOpenEnding.mockResolvedValueOnce(earlier);
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ checked: 2, skipped: 0 });
  expect(result.current?.hints.get(clip.id)).toMatchObject({ ...manual, trim });
});

it('replaces a temporary manual check with a verified replay and trim', async () => {
  const { mount, look } = phone();
  look.mockResolvedValueOnce(new Set());
  native.reviewOpenEnding.mockResolvedValue({ rank: 0.9, anchorMs: 8000, trimStartMs: 1000, trimEndMs: 12000 });
  const { result } = mount();
  await act(async () => result.current?.start());
  expect(result.current).toMatchObject({ skipped: 1, trims: undefined });
  expect(result.current?.defaults.get(clip.id)?.isDisputed).toBe(true);
  await act(async () => result.current?.start());
  expect(result.current?.defaults.get(clip.id)?.isDisputed).toBeUndefined();
  expect(result.current?.hints.get(clip.id)).toMatchObject({
    priority: 'possible',
    trim: { startMs: 1000, endMs: 12000 },
  });
});

it('leaves an edited video without an edit timestamp for manual review', () => {
  const { mount, row } = phone();
  row.version = versionText({ edited: true, editedAtMs: null });
  expect(mount().result.current).toBeUndefined();
});

it('keeps a manual answer through a Photos edit but drops the accepted trim', async () => {
  const { mount, read, row, openVideo, release } = phone();
  const marked = () => ({ ...read(), outcome: 'try' as const });
  const original = marked();
  native.reviewOpenEnding.mockResolvedValueOnce({ ...earlier, earlierSupport: 1 });
  const { result, rerender } = mount([original]);
  await act(async () => result.current?.start());
  expect(openVideo).toHaveBeenCalledWith(clip.id, { network: false, original: true });
  expect(release).toHaveBeenCalledOnce();
  expect(result.current?.hints.size).toBe(0);
  act(() => result.current?.trims?.apply());
  const save = (item: ReviewClip) =>
    acceptedReadings(
      readClips([item], new Map(), result.current!.defaults, result.current!.hints),
      result.current?.trims?.selected,
    ).get(item.id);
  expect(save(original)).toMatchObject({ outcome: 'try', trim, trimRevision: original.sourceRevision });
  row.libraryLink = 'replacement';
  const updated = marked();
  rerender([updated]);
  expect(result.current).toMatchObject({ checked: 0, total: 1, trims: undefined });
  expect(save(updated)).toEqual({ outcome: 'try', project: clip.project });
  expect(native.reviewOpenEnding).toHaveBeenCalledOnce();
});
