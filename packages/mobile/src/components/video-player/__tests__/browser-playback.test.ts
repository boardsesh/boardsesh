// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClimbVideoPlayback } from '../../../lib/video-post/climb-video-requests';

const server = vi.hoisted(() => ({
  answers: [] as (() => Promise<unknown>)[],
  asked: 0,
}));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoPlayback: () => {
    server.asked += 1;
    return (server.answers.shift() ?? (() => new Promise(() => {})))();
  },
}));

import { refreshDelay, useBrowserPlayback } from '../use-browser-playback';

const MINUTE = 60_000;
const NOW = Date.parse('2026-12-27T18:00:00.000Z');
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
  server.asked = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('refreshDelay', () => {
  it('asks a minute before the link ends', () => {
    expect(refreshDelay(new Date(NOW + 90 * MINUTE).toISOString(), NOW)).toBe(89 * MINUTE);
  });

  it.each([
    ['a link that has already ended', new Date(NOW - MINUTE).toISOString()],
    ['a link ending within the minute', new Date(NOW + 30_000).toISOString()],
    ['a date it cannot read', 'soon'],
  ])('waits five seconds at least for %s', (_label, expiresAt) => {
    expect(refreshDelay(expiresAt, NOW)).toBe(5_000);
  });

  it('never waits longer than a timer can', () => {
    expect(refreshDelay('9999-01-01T00:00:00.000Z', NOW)).toBe(2_147_483_647);
  });
});

describe('useBrowserPlayback', () => {
  it('asks again for a fresh link before the one it has ends', async () => {
    server.answers = [async () => links('first.mp4', 60), async () => links('second.mp4', 60)];
    const { result } = renderHook(() => useBrowserPlayback('video-1'));
    await settled();
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'first.mp4' } });
    await pass(58 * MINUTE);
    expect(server.asked).toBe(1);
    await pass(MINUTE);
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'second.mp4' } });
  });

  it('says so when the server will not let them watch it', async () => {
    server.answers = [refused];
    const { result } = renderHook(() => useBrowserPlayback('video-1'));
    await settled();
    expect(result.current.playback).toEqual({ kind: 'unavailable' });
  });

  it('keeps the link it has when a refresh gets no answer, and fails without one', async () => {
    server.answers = [async () => links('first.mp4', 60), () => Promise.reject(new Error('offline'))];
    const { result } = renderHook(() => useBrowserPlayback('video-1'));
    await settled();
    act(() => result.current.askAgain());
    await settled();
    expect(result.current.playback).toMatchObject({ kind: 'ready', playback: { mp4Url: 'first.mp4' } });

    server.answers = [() => Promise.reject(new Error('offline'))];
    const other = renderHook(() => useBrowserPlayback('video-2'));
    await settled();
    expect(other.result.current.playback).toEqual({ kind: 'failed' });
  });

  it('asks once at a time, however often it is asked', async () => {
    server.answers = [async () => links('first.mp4', 60)];
    const { result } = renderHook(() => useBrowserPlayback('video-1'));
    await settled();
    server.answers = [() => new Promise(() => {})];
    act(() => result.current.askAgain());
    act(() => result.current.askAgain());
    act(() => result.current.askAgain());
    await settled();
    expect(server.asked).toBe(2);
  });
});
