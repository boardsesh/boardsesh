// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { server } = vi.hoisted(() => ({
  server: { asked: 0, refreshed: 0, answer: async (): Promise<unknown> => null },
}));
vi.mock('@tanstack/react-query', () => {
  const client = { invalidateQueries: () => void (server.refreshed += 1) };
  return { useQueryClient: () => client };
});
vi.mock('../../../lib/video-post/climb-video-requests', () => ({
  climbVideoPlayback: () => {
    server.asked += 1;
    return server.answer();
  },
}));

import { climbVideoPlayback, type ClimbVideoPlayback } from '../../../lib/video-post/climb-video-requests';
import { useVideoLinks } from '../use-video-links';

const MINUTE = 60_000;
const links = (lastsMs: number): ClimbVideoPlayback => ({
  hlsUrl: `https://videos/${server.asked}.m3u8`,
  mp4Url: `https://videos/${server.asked}.mp4`,
  posterUrl: '',
  expiresAt: new Date(Date.now() + lastsMs).toISOString(),
});
const unavailable = () => {
  throw Object.assign(new Error('no'), {
    response: { status: 200, errors: [{ message: 'no', extensions: { code: 'CLIMB_VIDEO_UNAVAILABLE' } }] },
  });
};
const offline = () => {
  throw new Error('Network request failed');
};
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const watch = async (isWanted = true) => {
  const view = renderHook(({ wanted }) => useVideoLinks('one', wanted, climbVideoPlayback), {
    initialProps: { wanted: isWanted },
  });
  await pass(0);
  return view;
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(server, { asked: 0, refreshed: 0, answer: async () => links(90 * MINUTE) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the links a video plays from', () => {
  it('are asked for once, and not for a video that plays from this phone', async () => {
    const { result, rerender } = await watch(false);
    expect([server.asked, result.current.links]).toEqual([0, null]);
    rerender({ wanted: true });
    await pass(0);
    expect(result.current.links?.hlsUrl).toBe('https://videos/1.m3u8');
    rerender({ wanted: true });
    await pass(MINUTE);
    expect(server.asked).toBe(1);
  });

  it('are new just before the old ones run out', async () => {
    const { result } = await watch();
    await pass(88 * MINUTE);
    expect(server.asked).toBe(1);
    await pass(2 * MINUTE);
    expect([server.asked, result.current.links?.hlsUrl]).toEqual([2, 'https://videos/2.m3u8']);
    expect(result.current.serial).toBe(2);
  });

  it('are not asked for all the time by a phone with a wrong clock', async () => {
    server.answer = async () => links(-600 * MINUTE);
    await watch();
    await pass(50 * MINUTE);
    expect(server.asked).toBe(1);
    server.answer = async () => ({ ...links(0), expiresAt: 'no date' });
    await pass(10 * MINUTE);
    expect(server.asked).toBe(2);
    await pass(50 * MINUTE);
    expect(server.asked).toBe(2);
  });

  it('are asked for again every minute when the new ones do not come, while the old ones still play', async () => {
    const { result } = await watch();
    server.answer = async () => offline();
    await pass(89 * MINUTE);
    expect([server.asked, result.current.problem, result.current.links?.hlsUrl]).toEqual([
      2,
      null,
      'https://videos/1.m3u8',
    ]);
    await pass(2 * MINUTE);
    expect(server.asked).toBe(4);
    server.answer = async () => links(90 * MINUTE);
    await pass(MINUTE);
    expect(result.current.links?.hlsUrl).toBe('https://videos/5.m3u8');
  });

  it('are new when a video that played stops hours later, and not when a fresh one never played', async () => {
    const { result } = await watch();
    await act(async () => result.current.onBroke(false));
    expect([server.asked, result.current.problem]).toEqual([1, 'failed']);
    await act(async () => result.current.tryAgain());
    expect([server.asked, result.current.problem]).toEqual([2, null]);
    // A video that breaks again right away does not go round and round.
    await act(async () => result.current.onBroke(true));
    expect([server.asked, result.current.problem]).toEqual([2, 'failed']);
    await act(async () => result.current.tryAgain());
    await pass(10 * MINUTE);
    await act(async () => result.current.onBroke(true));
    await pass(0);
    expect([server.asked, result.current.problem]).toEqual([4, null]);
  });

  it('are new when the phone slept through the end of the old ones', async () => {
    const { result } = await watch();
    // Asleep, no timer ran.
    vi.setSystemTime(Date.now() + 120 * MINUTE);
    await act(async () => result.current.onBroke(false));
    await pass(0);
    expect([server.asked, result.current.problem, result.current.links?.hlsUrl]).toEqual([
      2,
      null,
      'https://videos/2.m3u8',
    ]);
  });

  it('go when nobody watches it, so there is one new player on the way back, and an old trouble is over', async () => {
    const { result, rerender } = await watch();
    rerender({ wanted: false });
    expect(result.current.links).toBeNull();
    server.answer = async () => offline();
    rerender({ wanted: true });
    await pass(0);
    expect(result.current.problem).toBe('failed');
    rerender({ wanted: false });
    expect(result.current.problem).toBeNull();
    server.answer = async () => unavailable();
    rerender({ wanted: true });
    await pass(0);
    rerender({ wanted: false });
    expect([result.current.problem, server.asked]).toEqual(['gone', 3]);
  });

  it('do not come for a video that is gone, and then the lists are asked again', async () => {
    server.answer = async () => unavailable();
    const { result } = await watch();
    expect([result.current.problem, server.refreshed]).toEqual(['gone', 2]);
    await pass(200 * MINUTE);
    expect(server.asked).toBe(1);
  });

  it('say so when they did not come', async () => {
    server.answer = async () => offline();
    const { result } = await watch();
    expect(result.current).toMatchObject({ problem: 'failed', links: null });
  });

  it("are nobody's once the screen is gone", async () => {
    const { unmount } = await watch();
    unmount();
    await pass(200 * MINUTE);
    expect(server.asked).toBe(1);
  });
});
