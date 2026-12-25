// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { FakeApp } from './fake-phone';

const connected = vi.hoisted(() => ({ app: null as FakeApp | null }));
vi.mock('../video-posts', async () => {
  const { startApp } = await import('./fake-phone');
  const app = startApp({ systemCarriesOn: false });
  connected.app = app;
  return { videoPosts: app.engine, postViews: app.views };
});
const { MB, PART_MS } = await import('./fake-phone');
const { useVideoPost, useVideoPosts, videoPostActions } = await import('../use-video-posts');
const app = connected.app as FakeApp;

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  app.signIn('alex');
});
afterEach(() => {
  app.signIn(null);
  vi.useRealTimers();
});

describe('the hooks', () => {
  it('follow one climb, and draw nothing for another', async () => {
    let drawn = 0;
    const here = renderHook(() => useVideoPosts({ boardName: 'kilter', climbUuid: 'climb-1' }));
    const elsewhere = renderHook(() => {
      drawn += 1;
      return useVideoPosts({ boardName: 'kilter', climbUuid: 'climb-2' });
    });
    let id = '';
    await act(async () => {
      id = await videoPostActions.post(app.pick(32 * MB));
    });
    const one = renderHook(() => useVideoPost(id));
    await wait(PART_MS / 2);
    expect(here.result.current).toMatchObject([{ id, percent: 25, status: { kind: 'uploading' } }]);
    expect(one.result.current).toBe(here.result.current[0]);
    await wait(PART_MS);
    expect(one.result.current?.percent).toBe(75);
    expect(elsewhere.result.current).toEqual([]);
    expect(drawn).toBe(1);

    act(() => videoPostActions.discard(id));
    expect(here.result.current).toEqual([]);
    expect(one.result.current).toBeNull();
  });

  it('pass on the answer about mobile data', async () => {
    act(() => app.setPhone({ metered: true }));
    const id = await videoPostActions.post(app.pick(80 * MB));
    const { result } = renderHook(() => useVideoPost(id));
    await wait(0);
    expect(result.current?.status.kind).toBe('mobile-data-question');
    act(() => videoPostActions.waitForWifi(id));
    expect(result.current?.status.kind).toBe('waiting-for-wifi');
    act(() => videoPostActions.allowMobileData(id));
    expect(result.current?.status.kind).toBe('uploading');
  });
});
