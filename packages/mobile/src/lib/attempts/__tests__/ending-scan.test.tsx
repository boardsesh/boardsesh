// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewClip } from '../review';
import type { Archive } from '../use-archive';
import { reviewEnding, useEndingScan } from '../use-ending-scan';

const { native, phone } = vi.hoisted(() => ({
  native: {
    reserveEnding: vi.fn(() => 'token'),
    cancelEnding: vi.fn(),
    reviewEnding: vi.fn<() => Promise<{ anchorMs?: number; rank?: number; mirrorSupport?: 1; unavailable?: 1 }>>(),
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
  it('clamps the preview and never infers a send from missing or invalid evidence', () => {
    expect(reviewEnding({ anchorMs: 500, rank: 0.84 }, 2200)).toEqual({ loop: [0, 2.2], priority: 'possible' });
    expect(reviewEnding({ anchorMs: 19999, rank: 0.79 }, 20000)).toEqual({ loop: [15, 20], priority: 'check' });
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
    expect(result.current?.defaults.size).toBe(0);
    expect(result.current?.likely).toEqual(list.slice(0, 2));
    expect(result.current?.uncertain).toEqual(list[2]);
    expect(result.current?.hints.get('try')).toEqual({ loop: [3.5, 8.5], priority: 'check' });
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
    await act(async () => {
      await result.current?.start();
    });
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'b', 'c'].map((id) => ['token', 'current', id]));
    expect(result.current?.likely).toEqual([clip('b')]);
    expect(result.current?.hints.size).toBe(2);
    expect(result.current?.checked).toBe(4);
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

  it('only asks to confirm checked sends and never invents a preview', async () => {
    native.reviewEnding.mockResolvedValueOnce({}).mockResolvedValueOnce({ unavailable: 1 });
    const clips = [clip('a'), clip('b')];
    const logs = new Map(clips.map(({ id }) => [id, { source: 'log', outcome: 'send' } as const]));
    const { result } = renderHook(() => useEndingScan(archive, clips, true, logs));
    expect(result.current?.defaults).toEqual(logs);
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current?.uncertain).toEqual(clips[0]);
    expect(result.current?.hints.get('a')?.loop).toBeUndefined();
    expect([...result.current!.defaults.keys()]).toEqual(['b']);
  });

  it('withholds a send through interruptions and removes a stale replay after retry', async () => {
    native.reviewEnding
      .mockResolvedValueOnce({ anchorMs: 7000, rank: 0.65, unavailable: 1 })
      .mockResolvedValueOnce({ unavailable: 1 })
      .mockResolvedValueOnce({});
    const clips = [clip('a')];
    const logs = new Map([['a', { source: 'log', outcome: 'send' } as const]]);
    const { result } = renderHook(() => useEndingScan(archive, clips, true, logs));
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => {
        await result.current?.start();
      });
      expect(result.current).toMatchObject({ checked: 0, interrupted: true });
      expect(result.current?.defaults.size).toBe(0);
      expect(result.current?.hints.get('a')).toEqual({ priority: 'check', loop: [3.5, 8.5] });
    }
    await act(async () => {
      await result.current?.start();
    });
    expect(result.current).toMatchObject({ checked: 1, interrupted: false });
    expect(result.current?.hints.get('a')).toEqual({ priority: 'check', loop: undefined });
    expect(result.current?.defaults.size).toBe(0);
  });

  it('skips clips answered during scanning and cancels when nothing is left', async () => {
    const first = Promise.withResolvers<{ anchorMs: number }>();
    const last = Promise.withResolvers<{ anchorMs: number }>();
    native.reviewEnding.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
    const { result, rerender } = renderHook((list: ReviewClip[]) => useEndingScan(archive, list, true), {
      initialProps: [clip('a'), clip('b'), clip('c')],
    });
    let job: Promise<void> | undefined;
    act(() => {
      job = result.current?.start();
    });
    rerender([clip('a'), clip('b', 'try'), clip('c')]);
    await act(async () => first.resolve({ anchorMs: 3000 }));
    expect(native.reviewEnding.mock.calls).toEqual(['a', 'c'].map((id) => ['token', 'current', id]));
    rerender([clip('a', 'send'), clip('b', 'try'), clip('c', 'try')]);
    expect(result.current).toBeUndefined();
    expect(native.cancelEnding).toHaveBeenCalledWith('token');
    await act(async () => {
      last.resolve({ anchorMs: 3000 });
      await job;
    });
  });

  it.each(['background', 'stop', 'new owner', 'blur', 'dismiss'])('ignores late returns on %s', async (cause) => {
    const list = [clip('a'), clip('b')];
    const reading = Promise.withResolvers<{ anchorMs: number; rank: number }>();
    native.reviewEnding.mockReturnValueOnce(reading.promise);
    const { result, rerender, unmount } = renderHook(({ enabled, owner }) => useEndingScan(owner, list, enabled), {
      initialProps: { enabled: true, owner: archive },
    });
    let job: Promise<void> | undefined;
    act(() => {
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
