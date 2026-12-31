// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { ClimbVideoPlayback } from '@/app/lib/climb-videos/climb-video-requests';
import type { VideoViewer } from '../use-video-viewer';

const server = vi.hoisted(() => ({
  answers: [] as (() => Promise<unknown>)[],
  asked: [] as { id: string; token: string | null }[],
}));
vi.mock('@/app/lib/climb-videos/climb-video-requests', async (importActual) => ({
  ...(await importActual<typeof import('@/app/lib/climb-videos/climb-video-requests')>()),
  fetchClimbVideoPlayback: (id: string, token: string | null) => {
    server.asked.push({ id, token });
    return (server.answers.shift() ?? (() => new Promise(() => {})))();
  },
}));

import { useVideoPlayback } from '../use-video-playback';

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-27T18:00:00.000Z');
const SIGNED_OUT: VideoViewer = { ready: true, token: null, key: 'anonymous' };
const links = (mp4Url: string, endsInMinutes: number): ClimbVideoPlayback => ({
  hlsUrl: `${mp4Url}.m3u8`,
  mp4Url,
  posterUrl: `${mp4Url}.jpg`,
  expiresAt: new Date(Date.now() + endsInMinutes * MINUTE).toISOString(),
});
const refused = () => {
  const errors = [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }];
  return Promise.reject(Object.assign(new Error('no'), { response: { status: 200, errors } }));
};
const settled = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  server.answers = [];
  server.asked = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useVideoPlayback', () => {
  it('asks for nothing before the visitor presses play', async () => {
    const { result } = renderHook(() => useVideoPlayback('video-1', false, SIGNED_OUT));
    await pass(10 * MINUTE);
    expect(server.asked).toEqual([]);
    expect(result.current.playback).toEqual({ kind: 'idle' });
  });

  it('waits for a signed-in visitor’s account before asking, then asks as them', async () => {
    server.answers = [async () => links('first.mp4', 60)];
    let viewer: VideoViewer = { ready: false };
    const { result, rerender } = renderHook(() => useVideoPlayback('video-1', true, viewer));
    await settled();
    expect(server.asked).toEqual([]);
    viewer = { ready: true, token: 'token-a', key: 'user-a:session' };
    rerender();
    await settled();
    expect(server.asked).toEqual([{ id: 'video-1', token: 'token-a' }]);
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'first.mp4' } });
  });

  it('backs off instead of asking every five seconds on a clock that runs ahead of the server', async () => {
    const endedLinks = async () => ({ ...links('x.mp4', 0), expiresAt: new Date(NOW - 3 * 60 * MINUTE).toISOString() });
    server.answers = Array.from({ length: 20 }, () => endedLinks);
    renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    const wait = async (seconds: number) => {
      for (let second = 0; second < seconds; second += 1) {
        await pass(1_000);
      }
    };
    // 5 + 10 + 20 + 40 + 80 + 160 seconds, then every five minutes.
    await wait(315);
    expect(server.asked).toHaveLength(7);
    await wait(10 * 60);
    expect(server.asked).toHaveLength(9);
  });

  it('drops the links of one account when another signs in, and asks for that one', async () => {
    server.answers = [async () => links('first.mp4', 60)];
    let viewer: VideoViewer = SIGNED_OUT;
    const { result, rerender } = renderHook(() => useVideoPlayback('video-1', true, viewer));
    await settled();
    server.answers = [() => new Promise(() => {})];
    viewer = { ready: true, token: 'token-b', key: 'user-b:session' };
    rerender();
    expect(result.current.playback).toEqual({ kind: 'asking' });
    await settled();
    expect(server.asked).toHaveLength(2);
  });

  it('keeps its links when only the token of the same account is refreshed', async () => {
    server.answers = [async () => links('first.mp4', 60)];
    let viewer: VideoViewer = { ready: true, token: 'old', key: 'user-a:session' };
    const { result, rerender } = renderHook(() => useVideoPlayback('video-1', true, viewer));
    await settled();
    viewer = { ready: true, token: 'new', key: 'user-a:session' };
    rerender();
    await settled();
    expect(server.asked).toHaveLength(1);
    expect(result.current.playback).toMatchObject({ kind: 'ready' });
  });

  it('asks again for a fresh link before the one it has ends', async () => {
    server.answers = [async () => links('first.mp4', 60), async () => links('second.mp4', 60)];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'first.mp4' } });
    await pass(58 * MINUTE);
    expect(server.asked).toHaveLength(1);
    await pass(MINUTE);
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'second.mp4' } });
  });

  it('says so when the server will not let them watch it', async () => {
    server.answers = [refused];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    expect(result.current.playback).toEqual({ kind: 'unavailable' });
  });

  it('keeps the link it has when a timed refresh gets no answer, and fails without one', async () => {
    server.answers = [async () => links('first.mp4', 2), () => Promise.reject(new Error('offline'))];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    await pass(MINUTE);
    expect(server.asked).toHaveLength(2);
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'first.mp4' } });

    server.answers = [() => Promise.reject(new Error('offline'))];
    const other = renderHook(() => useVideoPlayback('video-2', true, SIGNED_OUT));
    await settled();
    expect(other.result.current.playback).toEqual({ kind: 'failed' });
  });

  it('fails, with nothing left to play, when asking again after a dead link gets no answer', async () => {
    // The tab slept past the link's end, and the visitor came back offline: the player's source failed.
    server.answers = [async () => links('first.mp4', 60), () => Promise.reject(new Error('offline'))];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    act(() => result.current.askAgain());
    await settled();
    expect(server.asked).toHaveLength(2);
    expect(result.current.playback).toEqual({ kind: 'failed' });

    server.answers = [async () => links('second.mp4', 60)];
    act(() => result.current.askAgain());
    await settled();
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'second.mp4' } });
  });

  it('fails when the source dies during a timed refresh that then gets no answer', async () => {
    let reject: (error: Error) => void = () => {};
    server.answers = [
      async () => links('first.mp4', 2),
      () =>
        new Promise((_, rejectWith) => {
          reject = rejectWith;
        }),
    ];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    await pass(MINUTE);
    act(() => result.current.askAgain());
    await act(async () => reject(new Error('offline')));
    await settled();
    expect(server.asked).toHaveLength(2);
    expect(result.current.playback).toEqual({ kind: 'failed' });
  });

  it('asks once at a time, however often it is asked', async () => {
    server.answers = [async () => links('first.mp4', 60)];
    const { result } = renderHook(() => useVideoPlayback('video-1', true, SIGNED_OUT));
    await settled();
    server.answers = [() => new Promise(() => {})];
    act(() => result.current.askAgain());
    act(() => result.current.askAgain());
    act(() => result.current.askAgain());
    await settled();
    expect(server.asked).toHaveLength(2);
  });
});
