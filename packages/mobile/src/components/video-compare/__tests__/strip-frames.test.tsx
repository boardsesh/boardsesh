// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';

vi.mock('react-native', () => ({ PixelRatio: { getPixelSizeForLayoutSize: (points: number) => points * 3 } }));

import { useStripFrames } from '../use-strip-frames';

const still = (at: number) => ({ at });
function fakePlayer(load: (at: number) => Promise<unknown[]>) {
  const generateThumbnailsAsync = vi.fn(([at]: number[]) => load(at));
  return { player: { generateThumbnailsAsync } as unknown as VideoPlayer, generateThumbnailsAsync };
}

afterEach(cleanup);

describe('useStripFrames', () => {
  it('reads one still at a time, each from the middle of its part', async () => {
    const waiting: ((frames: unknown[]) => void)[] = [];
    const { player, generateThumbnailsAsync } = fakePlayer(() => new Promise((resolve) => waiting.push(resolve)));
    const { result } = renderHook(() => useStripFrames(player, 20, 2, 56));
    expect(generateThumbnailsAsync).toHaveBeenCalledTimes(1);
    await act(async () => waiting[0]([still(5)]));
    expect(result.current).toEqual([still(5)]);
    await act(async () => waiting[1]([still(15)]));
    expect(result.current).toEqual([still(5), still(15)]);
    expect(generateThumbnailsAsync.mock.calls.map(([[at]]) => at)).toEqual([5, 15]);
  });

  it('stops reading when the step closes, and does without on a video it can not read', async () => {
    const waiting: ((frames: unknown[]) => void)[] = [];
    const slow = fakePlayer(() => new Promise((resolve) => waiting.push(resolve)));
    const { unmount } = renderHook(() => useStripFrames(slow.player, 20, 3, 56));
    unmount();
    await act(async () => waiting[0]([still(3)]));
    expect(slow.generateThumbnailsAsync).toHaveBeenCalledTimes(1);

    const broken = fakePlayer(() => Promise.reject(new Error('unreadable')));
    const { result } = renderHook(() => useStripFrames(broken.player, 20, 3, 56));
    await act(async () => {});
    expect(result.current).toEqual([]);
  });
});
