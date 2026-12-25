// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoEdit } from '@boardsesh/video-edit';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('expo-video', async () => (await import('../../video-compare/__tests__/fake-video')).expoVideo);

import { becomes, newest, players, reports } from '../../video-compare/__tests__/fake-video';
import { usePostPreview } from '../use-post-preview';
import { appGoes, resetNative } from './fake-native';

let kept: VideoEdit;
const read = () => kept;
const open = (muted = false) =>
  renderHook((props: { muted: boolean }) => usePostPreview('try.mov', 19_000, read, props.muted), {
    initialProps: { muted },
  });
const player = () => newest('try.mov');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  players.length = 0;
  resetNative();
  kept = { version: 1, trim: { startMs: 2_000, endMs: 12_000 }, muted: false, coverAtMs: null, layers: [] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('usePostPreview', () => {
  it('waits still at the first frame that is kept, and says when it can play', () => {
    const { result } = open();
    expect([player().playing, player().currentTime, result.current.isReady]).toEqual([false, 2, false]);
    becomes('try.mov', 'readyToPlay');
    expect(result.current.isReady).toBe(true);
    expect(player().playing).toBe(false);
  });

  it('plays only what is kept, over and over, with the sound it will have', () => {
    const { result, rerender } = open();
    becomes('try.mov', 'readyToPlay');
    act(() => result.current.toggle());
    expect([player().playing, player().muted, result.current.isPlaying]).toEqual([true, false, true]);
    reports('try.mov', 11.9);
    expect(result.current.playhead.value).toBe(11_900);
    reports('try.mov', 12.01);
    expect([player().currentTime, player().playing]).toEqual([2, true]);
    rerender({ muted: true });
    expect(player().muted).toBe(true);
  });

  it('starts over when the file ends before the trim does', () => {
    const { result } = open();
    act(() => result.current.toggle());
    act(() => {
      player().playing = false;
      player().emit('playToEnd');
    });
    expect([player().currentTime, player().playing]).toEqual([2, true]);
    act(() => result.current.toggle());
    act(() => player().emit('playToEnd'));
    expect(player().playing).toBe(false);
  });

  it('goes on from where the climber looked, unless that is outside of what is kept', () => {
    const { result } = open();
    act(() => result.current.showAt(6_000, true));
    act(() => result.current.toggle());
    expect(player().currentTime).toBe(6);
    act(() => result.current.showAt(15_000, true));
    expect([result.current.isPlaying, player().playing, player().currentTime]).toEqual([false, false, 15]);
    act(() => result.current.toggle());
    expect(player().currentTime).toBe(2);
  });

  it('follows a finger at the pace of the video, and always to the last place', () => {
    const { result } = open();
    vi.advanceTimersByTime(1_000);
    act(() => {
      result.current.showAt(3_000, false);
      result.current.showAt(3_500, false);
    });
    expect([player().currentTime, result.current.playhead.value]).toEqual([3, 3_500]);
    act(() => result.current.showAt(3_500, true));
    expect(player().currentTime).toBe(3.5);
    // The very end of a file has no frame to show.
    act(() => result.current.showAt(19_000, true));
    expect(player().currentTime).toBeLessThan(19);
  });

  it('stops when the app goes away, and stays stopped', () => {
    const { result } = open();
    act(() => result.current.toggle());
    appGoes('background');
    expect([player().playing, result.current.isPlaying]).toEqual([false, false]);
    appGoes('active');
    expect(player().playing).toBe(false);
  });

  it('says when this phone can not play it', () => {
    const { result } = open();
    becomes('try.mov', 'error');
    expect([result.current.hasFailed, result.current.isReady]).toEqual([true, false]);
  });

  it('stops asking to play a video that breaks half way', () => {
    const { result } = open();
    becomes('try.mov', 'readyToPlay');
    act(() => result.current.toggle());
    becomes('try.mov', 'error');
    expect(result.current).toMatchObject({ hasFailed: true, isReady: false, isPlaying: false });
    expect(player().playing).toBe(false);
  });

  it('lets go of the player when the screen goes', () => {
    const { result, unmount } = open();
    act(() => result.current.toggle());
    unmount();
    player().currentTime = 15;
    player().emit('timeUpdate');
    player().emit('playToEnd');
    expect(player().currentTime).toBe(15);
  });
});
