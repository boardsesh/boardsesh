// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../modules/attempt-storage/src';
import type { ReviewClip } from '../review';
import type { Archive } from '../use-archive';
import { reviewEnding, useEndingScan } from '../use-ending-scan';

const { native, phone } = vi.hoisted(() => ({
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<() => Promise<EndingReading>>(),
  },
  phone: {
    background: () => {},
    currentState: 'active',
    addEventListener: (_: string, listener: (state: string) => void) => {
      phone.background = () => listener('background');
      return { remove: () => {} };
    },
  },
}));
vi.mock('react-native', () => ({ AppState: phone }));
vi.mock('../../../../modules/attempt-storage/src', () => ({ attemptStorage: native }));

const clip = (id: string, outcome: ReviewClip['outcome'] = null): ReviewClip => ({
  id,
  outcome,
  durationMs: 20_000,
  addedAt: 1,
  filmedMs: null,
  project: null,
  bytes: 1000,
  width: 540,
  height: 960,
});
const current = vi.fn(() => true);
const archive = {
  current,
  key: 'current',
  uri: (id: string) => (id === 'gone' ? null : 'file:///movie.mp4'),
} as unknown as Archive;

beforeEach(() => {
  vi.clearAllMocks();
  current.mockReturnValue(true);
  native.reviewEnding.mockReset();
});
afterEach(cleanup);

describe('private ending scans', () => {
  const manual = { priority: 'check', needsConfirmation: true };

  it('keeps a review-only loop at its exact start even when Photos rounds the end down', () => {
    expect(reviewEnding({ reviewOnlyStartMs: 0 }, 5_000)).toEqual({
      priority: 'check',
      needsConfirmation: true,
      loop: [0, 5],
    });
    expect(reviewEnding({ reviewOnlyStartMs: 15_001 }, 20_000)?.loop).toEqual([15.001, 20]);
  });

  it('withholds the loop and automatic answers for invalid or mixed review-only readings', () => {
    const ranked = { anchorMs: 9_000, rank: 0.91, trimStartMs: 4_000, trimEndMs: 12_000 };
    for (const reading of [
      { reviewOnlyStartMs: -1 },
      { reviewOnlyStartMs: 10.5 },
      { reviewOnlyStartMs: Number.NaN },
      { reviewOnlyStartMs: 15_002 },
      { reviewOnlyStartMs: 8_000, ...ranked },
      { reviewOnlyCrowded: 1 as const, ...ranked },
      { reviewOnlyCrowded: 1 as const, reviewOnlyStartMs: 8_000 },
      { reviewOnlyStartMs: 8_000, mirrorSupport: 1 as const },
      { reviewOnlyStartMs: 8_000, unavailable: 1 as const },
      { reviewOnlyStartMs: 8_000, unexpected: 1 },
    ]) {
      expect(reviewEnding(reading, 20_000)).toEqual({ priority: 'check', needsConfirmation: true });
    }
    expect(reviewEnding({ reviewOnlyStartMs: 0 }, 4_998)?.loop).toBeUndefined();
    expect(reviewEnding({ reviewOnlyStartMs: 0 }, Number.NaN)?.loop).toBeUndefined();
  });

  it('keeps recovered replays out of sends and trims, and clears only a logged attempt', async () => {
    const clips = [clip('send'), clip('try'), clip('unlinked')];
    native.reviewEnding.mockResolvedValue({ reviewOnlyStartMs: 7_250 });
    const logs = new Map([
      ['send', { source: 'log', outcome: 'send' } as const],
      ['try', { source: 'log', outcome: 'try' } as const],
    ]);
    const { result, rerender } = renderHook(
      (linked: boolean) => useEndingScan(archive, clips, true, linked ? logs : undefined),
      { initialProps: true },
    );
    expect(result.current?.defaults).toEqual(logs);
    await act(async () => result.current?.start());
    for (const linked of [true, false, true]) {
      rerender(linked);
      expect([...result.current!.defaults.keys()]).toEqual(linked ? ['send'] : []);
      expect(result.current?.likely).toEqual([]);
      expect(result.current?.uncertain).toEqual(clips[linked ? 1 : 0]);
      expect(result.current?.trims).toBeUndefined();
      for (const { id } of clips) {
        expect(result.current?.hints.get(id)).toEqual({
          priority: 'check',
          loop: [7.25, 12.25],
          needsConfirmation: true,
        });
      }
    }
  });

  it.each(['send', 'try'] as const)(
    'keeps a logged send and withholds an attempt, with a logged %s, during interrupted review and after retry',
    async (outcome) => {
      const clips = [clip('a')];
      const logs = new Map([['a', { source: 'log', outcome } as const]]);
      native.reviewEnding
        .mockResolvedValueOnce({ reviewOnlyInterrupted: 1, unavailable: 1 })
        .mockResolvedValueOnce({ reviewOnlyStartMs: 10_125 });
      const { result } = renderHook(() => useEndingScan(archive, clips, true, logs));
      expect(result.current?.defaults).toEqual(logs);
      await act(async () => result.current?.start());
      expect(result.current).toMatchObject({ checked: 0, interrupted: true, likely: [], trims: undefined });
      expect(result.current?.defaults.has('a')).toBe(outcome === 'send');
      expect(result.current?.hints.get('a')).toEqual({ priority: 'check', needsConfirmation: true });
      await act(async () => result.current?.start());
      expect(result.current).toMatchObject({ checked: 1, interrupted: false, likely: [], trims: undefined });
      expect(result.current?.defaults.has('a')).toBe(outcome === 'send');
      expect(result.current?.hints.get('a')).toEqual({
        priority: 'check',
        needsConfirmation: true,
        loop: [10.125, 15.125],
      });
    },
  );

  it.each(['empty', 'error', 'missing', 'ranked', 'mirrored'])(
    'keeps an interrupted bystander check manual through further interruptions and retries (%s)',
    async (retry) => {
      const clips = [clip('a')];
      const logs = new Map([['a', { source: 'log', outcome: 'try' } as const]]);
      const uri = vi.fn<() => string | null>(() => 'file:///movie.mp4');
      const owner = { current, key: 'owner', uri } as unknown as Archive;
      const ranked = { anchorMs: 9_000, rank: 0.95, trimStartMs: 4_000, trimEndMs: 12_000 };
      native.reviewEnding
        .mockResolvedValueOnce({ reviewOnlyInterrupted: 1, unavailable: 1 })
        .mockResolvedValueOnce({ anchorMs: 7_000, rank: 0.65, unavailable: 1 })
        .mockResolvedValueOnce({ unavailable: 1 });
      const { result } = renderHook(() => useEndingScan(owner, clips, true, logs));
      for (let pass = 0; pass < 3; pass++) {
        await act(async () => result.current?.start());
        expect(result.current).toMatchObject({ interrupted: true, checked: 0 });
        expect(result.current?.hints.get('a')).toEqual(manual);
        expect(result.current?.defaults.size).toBe(0);
      }
      if (retry === 'error') {
        native.reviewEnding.mockRejectedValueOnce(new Error('unreadable'));
      } else if (retry === 'missing') {
        uri.mockReturnValue(null);
      } else if (retry === 'mirrored') {
        native.reviewEnding.mockResolvedValueOnce({ ...ranked, rank: 0.65, mirrorSupport: 1 });
      } else {
        native.reviewEnding.mockResolvedValueOnce(retry === 'ranked' ? ranked : {});
      }
      await act(async () => result.current?.start());
      const failed = retry === 'error' || retry === 'missing';
      expect(result.current).toMatchObject({ interrupted: false, likely: [], trims: undefined });
      expect(result.current?.checked).toBe(failed ? 0 : 1);
      expect(result.current?.hints.get('a')).toEqual(failed ? undefined : manual);
      expect(result.current?.defaults.size).toBe(0);
    },
  );

  it('accepts a bounded interval around the release without changing the ending or priority', () => {
    const reading = { anchorMs: 9_000, rank: 0.91, trimStartMs: 4_000, trimEndMs: 12_000 };
    expect(reviewEnding(reading, 20_000)).toEqual({
      priority: 'possible',
      loop: [5.5, 10.5],
      trim: { startMs: 4_000, endMs: 12_000 },
    });
    expect(reviewEnding({ ...reading, trimEndMs: 20_001 }, 20_000)?.trim).toEqual({ startMs: 4_000, endMs: 20_000 });
    expect(reviewEnding({ ...reading, trimEndMs: 80_000 }, 95_000)?.trim).toEqual({ startMs: 4_000, endMs: 80_000 });
    for (const malformed of [
      { rank: Number.NaN },
      { rank: 2 },
      { rank: undefined },
      { trimStartMs: undefined },
      { trimEndMs: undefined },
      { trimStartMs: -1 },
      { trimStartMs: 4000.5 },
      { trimStartMs: 9_000 },
      { trimEndMs: 9_000 },
      { trimEndMs: 20_002 },
      { trimEndMs: Infinity },
      { trimStartMs: 0, trimEndMs: 20_000 },
      { trimStartMs: 8_000, trimEndMs: 10_999 },
      { unavailable: 1 as const },
    ]) {
      const hint = reviewEnding({ ...reading, ...malformed }, 20_000);
      expect(hint?.loop).toEqual([5.5, 10.5]);
      expect(hint?.trim).toBeUndefined();
    }
  });

  it('keeps accepted trims scoped to the completed checks and the current archive', async () => {
    const suggestion = { anchorMs: 8000, rank: 0.7, trimStartMs: 2000, trimEndMs: 12_000 };
    native.reviewEnding
      .mockResolvedValueOnce(suggestion)
      .mockResolvedValueOnce({ ...suggestion, unavailable: 1 })
      .mockResolvedValue(suggestion);
    const clips = [clip('a'), clip('b')];
    const { result, rerender } = renderHook(({ owner, list }) => useEndingScan(owner, list, true), {
      initialProps: { owner: archive, list: clips },
    });
    await act(async () => result.current?.start());
    expect(result.current?.interrupted).toBe(true);
    expect(result.current?.trims?.remaining).toBe(1);
    expect(result.current?.trims?.selected.size).toBe(0);
    act(() => result.current?.trims?.apply());
    rerender({ owner: archive, list: [...clips, clip('added')] });
    await act(async () => result.current?.start());
    expect(result.current?.trims?.offered.size).toBe(3);
    expect(result.current?.trims?.remaining).toBe(2);
    expect([...result.current!.trims!.selected.keys()]).toEqual(['a']);
    rerender({ owner: archive, list: [clip('a', 'send')] });
    expect(result.current).toMatchObject({ checked: 1, total: 1, likely: [], uncertain: undefined });
    expect(result.current?.trims?.selected.size).toBe(1);
    rerender({ owner: archive, list: [{ ...clip('a'), missing: true }] });
    expect(result.current).toBeUndefined();
    const other = { current, uri: () => 'file:///movie.mp4', key: 'next' } as unknown as Archive;
    rerender({ owner: other, list: clips });
    expect(result.current?.trims).toBeUndefined();
    await act(async () => result.current?.start());
    expect(result.current?.trims?.remaining).toBe(2);
    expect(result.current?.trims?.selected.size).toBe(0);
  });

  it('clamps the preview and never infers a send from missing or invalid evidence', () => {
    expect(reviewEnding({ anchorMs: 500, rank: 0.84 }, 2200)).toEqual({ loop: [0, 2.2], priority: 'possible' });
    expect(reviewEnding({ anchorMs: 19999, rank: 0.79 }, 20000)).toEqual({ ...manual, loop: [15, 20] });
    expect(reviewEnding({ anchorMs: 11000 }, 20000)).toEqual({ loop: [7.5, 12.5], priority: 'replay' });
    expect(reviewEnding({ anchorMs: 5000, rank: 2 }, 20000)?.priority).toBe('replay');
    expect(reviewEnding({ anchorMs: 1000, rank: 0.5 }, 12000)?.priority).toBe('check');
    expect(reviewEnding({ anchorMs: 1000, rank: 0.49 }, 12000)?.priority).toBe('replay');
    expect(reviewEnding({ anchorMs: -1, rank: 1 }, 20000)).toBeNull();
    expect(reviewEnding({ anchorMs: 20000, rank: 1 }, 20000)).toBeNull();
    expect(reviewEnding({}, 20000)).toBeNull();
  });

  it('uses a mirrored view only for uncertain releases and never accepts a result from it', async () => {
    const reading = { anchorMs: 7000, mirrorSupport: 1 } as const;
    expect(reviewEnding(reading, 20000)?.priority).toBe('replay');
    expect(reviewEnding({ ...reading, rank: 0.49 }, 20000)?.priority).toBe('replay');
    expect(reviewEnding({ ...reading, rank: Number.NaN }, 20000)?.priority).toBe('replay');
    native.reviewEnding.mockResolvedValue({ ...reading, rank: 0.5 });
    const list = [clip('unlinked'), clip('send'), clip('try'), clip('chosen', 'try')];
    const { result, rerender } = renderHook(
      (hasLogs: boolean) =>
        useEndingScan(
          archive,
          list,
          true,
          hasLogs
            ? new Map([
                ['send', { source: 'log', outcome: 'send' }],
                ['try', { source: 'log', outcome: 'try' }],
              ])
            : undefined,
        ),
      { initialProps: false },
    );
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current?.likely).toEqual(list.slice(0, 3));
    rerender(true);
    expect([...result.current!.defaults.keys()]).toEqual(['send']);
    expect(result.current?.likely).toEqual(list.slice(0, 1));
    expect(result.current?.uncertain).toEqual(list[2]);
    expect(result.current?.hints.get('try')).toEqual({ ...manual, loop: [3.5, 8.5] });
    expect(native.reviewEnding).toHaveBeenCalledTimes(3);
  });

  it('starts only on demand, skips marked and missing clips and continues after a read failure', async () => {
    const list = [
      clip('gone'),
      clip('confirmed', 'try'),
      clip('a'),
      clip('b'),
      clip('c'),
      { ...clip('absent'), missing: true },
    ];
    native.reviewEnding
      .mockRejectedValueOnce(new Error('unreadable'))
      .mockResolvedValueOnce({ anchorMs: 7_000, rank: 0.8 })
      .mockResolvedValueOnce({ anchorMs: 13_000 });
    const { result, rerender } = renderHook(({ clips }) => useEndingScan(archive, clips, true), {
      initialProps: { clips: list },
    });
    expect(native.reserveEnding).not.toHaveBeenCalled();
    await act(async () => result.current?.start());
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'b', 'c'].map((id) => ['token', 'current', id]));
    expect(result.current?.likely).toEqual([clip('b')]);
    expect(result.current?.hints.size).toBe(2);
    expect(result.current).toMatchObject({ checked: 2, skipped: 2 });
    expect(list[3].outcome).toBeNull();
    rerender({ clips: [clip('b', 'try'), clip('c')] });
    expect(result.current?.likely).toEqual([]);
  });

  it('keeps earlier hints and retries the interrupted clip before checking more endings', async () => {
    const list = [clip('a'), clip('b'), clip('c')];
    native.reviewEnding
      .mockResolvedValueOnce({ anchorMs: 7000, rank: 0.96 })
      .mockResolvedValueOnce({ unavailable: 1 })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ anchorMs: 9000, rank: 0.6 });
    const { result } = renderHook(() => useEndingScan(archive, list, true));
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current).toMatchObject({ running: false, interrupted: true, checked: 1, likely: [list[0]] });
    expect(native.reviewEnding).toHaveBeenCalledTimes(2);
    await act(async () => {
      await result.current?.start();
    });
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'b', 'b', 'c'].map((id) => ['token', 'current', id]));
    expect(result.current).toMatchObject({ interrupted: false, checked: 3, likely: [list[0]], uncertain: list[2] });
  });

  it('clears the retry prompt when the failed clip is answered manually', async () => {
    native.reviewEnding.mockResolvedValueOnce({ unavailable: 1 });
    const { result, rerender } = renderHook((list: ReviewClip[]) => useEndingScan(archive, list, true), {
      initialProps: [clip('a'), clip('b')],
    });
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current).toMatchObject({ checked: 0, interrupted: true });
    rerender([clip('a', 'try'), clip('b')]);
    expect(result.current).toMatchObject({ checked: 0, interrupted: false, total: 1 });
  });

  it('keeps the replay but removes conflicting sends from both the header and row', async () => {
    native.reviewEnding.mockResolvedValueOnce({ anchorMs: 7000, rank: 0.96 });
    const list = [clip('a')];
    const { result, rerender } = renderHook(
      (hasLog: boolean) =>
        useEndingScan(archive, list, true, hasLog ? new Map([['a', { source: 'log', outcome: 'try' }]]) : undefined),
      { initialProps: false },
    );
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current?.likely).toEqual(list);
    rerender(true);
    expect(result.current?.likely).toEqual([]);
    expect(result.current?.defaults.has('a')).toBe(false);
    expect(result.current?.uncertain).toEqual(list[0]);
    expect(result.current?.hints.get('a')).toEqual({ loop: [3.5, 8.5], priority: 'check' });
  });

  it('flags the inconclusive and interrupted sends without flagging the next one', async () => {
    native.reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce({ unavailable: 1 });
    const clips = [clip('a'), clip('b'), clip('c')];
    const logs = new Map(clips.map(({ id }) => [id, { source: 'log', outcome: 'send' } as const]));
    const { result } = renderHook(() => useEndingScan(archive, clips, true, logs));
    expect(result.current?.defaults).toEqual(logs);
    await act(async () => result.current?.start());
    expect(result.current?.uncertain).toEqual(clips[0]);
    expect(result.current?.hints.get('a')?.loop).toBeUndefined();
    expect(result.current?.hints.get('b')).toEqual({ priority: 'check' });
    expect(result.current?.hints.has('c')).toBe(false);
    expect(result.current?.defaults).toEqual(logs);
  });

  it.each(['send', 'try'] as const)('settles a logged %s after an empty retry', async (outcome) => {
    const candidate = outcome === 'try' ? { rank: 0.28, matchReview: 0 as const } : { rank: 0.65 };
    native.reviewEnding
      .mockResolvedValueOnce({ anchorMs: 7000, ...candidate, unavailable: 1 })
      .mockResolvedValueOnce({ unavailable: 1 })
      .mockResolvedValueOnce({});
    const clips = [clip('a')];
    const logs = new Map([['a', { source: 'log', outcome } as const]]);
    const kept = outcome === 'send' ? logs : new Map();
    const { result } = renderHook(() => useEndingScan(archive, clips, true, logs));
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => result.current?.start());
      expect(result.current).toMatchObject({ checked: 0, interrupted: true });
      expect(result.current?.defaults).toEqual(kept);
      expect(result.current?.hints.get('a')).toEqual({ ...manual, loop: [3.5, 8.5] });
    }
    await act(async () => result.current?.start());
    expect(result.current).toMatchObject({ checked: 1, interrupted: false });
    expect(result.current?.hints.get('a')).toEqual(manual);
    expect(result.current?.defaults).toEqual(kept);
  });

  it('skips clips answered during scanning and cancels when nothing is left', async () => {
    const first = Promise.withResolvers<{ anchorMs: number }>();
    const last = Promise.withResolvers<{ anchorMs: number }>();
    native.reviewEnding.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    const { result, rerender } = renderHook((list: ReviewClip[]) => useEndingScan(archive, list, true), {
      initialProps: [clip('a'), clip('b'), clip('c')],
    });
    let job: Promise<void> | undefined;
    await act(async () => {
      job = result.current?.start();
    });
    rerender([clip('a'), clip('b', 'try'), clip('c')]);
    await act(async () => first.resolve({ anchorMs: 3000 }));
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'c'].map((id) => ['token', 'current', id]));
    rerender([clip('a', 'send'), clip('b', 'try'), clip('c', 'try')]);
    expect(result.current).toMatchObject({ running: false, checked: 1, total: 3 });
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    await act(async () => {
      last.resolve({ anchorMs: 3000 });
      await job;
    });
    expect(native.reviewEnding).toHaveBeenCalledTimes(2);
    expect(result.current?.hints.size).toBe(0);
  });

  it.each(['background', 'stop', 'new owner', 'blur', 'dismiss'])('ignores late returns on %s', async (cause) => {
    const list = [clip('a'), clip('b')];
    const reading = Promise.withResolvers<{ anchorMs: number; rank: number }>();
    native.reviewEnding.mockReturnValueOnce(reading.promise);
    const { result, rerender, unmount } = renderHook(({ enabled, owner }) => useEndingScan(owner, list, enabled), {
      initialProps: { enabled: true, owner: archive },
    });
    let job: Promise<void> | undefined;
    await act(async () => {
      job = result.current?.start();
    });
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    act(() => {
      if (cause === 'stop') {
        result.current?.stop();
      }
      if (cause === 'background') {
        phone.background();
      }
      if (cause === 'new owner') {
        rerender({ enabled: true, owner: { current, key: 'another' } as unknown as Archive });
      }
      if (cause === 'blur') {
        rerender({ enabled: false, owner: archive });
      }
      if (cause === 'dismiss') {
        unmount();
      }
    });
    await act(async () => {
      reading.resolve({ anchorMs: 3333, rank: 0.98 });
      await job;
    });
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    expect(native.reviewEnding).toHaveBeenCalledTimes(1);
    expect(result.current?.likely).toEqual([]);
  });
});

it('leaves videos in their own photos out, and has nothing to offer when there is no other', async () => {
  native.reviewEnding.mockResolvedValue({ anchorMs: 5000, rank: 0.9 });
  const linked: ReviewClip = { ...clip('linked'), link: 'here' };
  const { result, rerender } = renderHook(({ clips }) => useEndingScan(archive, clips, true), {
    initialProps: { clips: [linked, clip('ours')] },
  });
  expect(result.current).toMatchObject({ checked: 0, total: 1 });
  await act(async () => result.current?.start());
  expect(native.reviewEnding.mock.calls).toEqual([['token', 'current', 'ours']]);
  expect(result.current).toMatchObject({ checked: 1, total: 1 });
  rerender({ clips: [linked] });
  expect(result.current).toBeUndefined();
});

it('stops when the last scannable video is answered while a Photos link remains', async () => {
  const linked: ReviewClip = { ...clip('linked'), link: 'here' };
  const last = Promise.withResolvers<EndingReading>();
  native.reviewEnding
    .mockResolvedValueOnce({ anchorMs: 10_000, rank: 0.94, trimStartMs: 1000, trimEndMs: 13_000 })
    .mockReturnValueOnce(last.promise);
  const { result, rerender } = renderHook((clips: ReviewClip[]) => useEndingScan(archive, clips, true), {
    initialProps: [clip('a'), clip('b'), linked],
  });
  let job: Promise<void> | undefined;
  await act(async () => {
    job = result.current?.start();
  });
  expect(result.current).toMatchObject({ checked: 1, total: 2, running: true });
  rerender([clip('a', 'send'), clip('b', 'try'), linked]);
  expect(native.cancelEnding).toHaveBeenCalledWith('token');
  expect(result.current).toMatchObject({ checked: 0, total: 0, running: false });
  expect(result.current?.trims).toBeDefined();
  await act(async () => {
    last.resolve({ anchorMs: 3000 });
    await job;
  });
});
