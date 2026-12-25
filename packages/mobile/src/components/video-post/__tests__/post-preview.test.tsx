// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSticker, type Sticker, type VideoEdit } from '@boardsesh/video-edit';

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

  describe('with the board before the video', () => {
    const openWithCard = (beforeMs = 2_000) => {
      const made = newSticker('board', { kind: 'board' });
      kept = { ...kept, layers: [{ ...made, content: { ...made.content, show: 'before', beforeMs } } as Sticker] };
      const { result } = open();
      act(() => result.current.showCard(true));
      const now = () => [result.current.playhead.value, player().playing, result.current.isPlaying];
      return { result, now, toggle: () => act(() => result.current.toggle()) };
    };
    const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

    it('plays that first, then the video from its first frame', () => {
      const { now, toggle } = openWithCard();
      toggle();
      // The playhead runs up to where the video starts, and the video waits there.
      expect([now(), player().currentTime]).toEqual([[2_000, false, true], 2]);
      wait(1_999);
      expect(player().playing).toBe(false);
      wait(1);
      expect([now(), player().currentTime]).toEqual([[2_000, true, true], 2]);
      // A player can start a hair early, and the board stays away then.
      reports('try.mov', 1.98);
      expect(now()[0]).toBe(2_000);
    });

    it('goes on in the middle of the board after a pause', () => {
      const { now, toggle } = openWithCard();
      toggle();
      wait(500);
      toggle();
      expect(now()).toEqual([500, false, false]);
      wait(5_000);
      expect(player().playing).toBe(false);
      toggle();
      wait(1_499);
      expect(player().playing).toBe(false);
      wait(1);
      expect(player().playing).toBe(true);
    });

    it('shows it again every time the video starts over, and not from the middle of the video', () => {
      const { result, toggle } = openWithCard();
      act(() => result.current.showAt(6_000, true));
      toggle();
      expect([player().playing, player().currentTime]).toEqual([true, 6]);
      reports('try.mov', 12.01);
      expect([player().playing, player().currentTime]).toEqual([false, 2]);
      // Nothing the player still says about where it was counts now.
      reports('try.mov', 12.02);
      player().currentTime = 2;
      wait(2_000);
      expect([player().playing, player().currentTime]).toEqual([true, 2]);
    });

    it('stands still on it where the climber looks, with the video at its first frame', () => {
      const { result, now } = openWithCard(1_000);
      act(() => result.current.showAt(1_400, true));
      expect([now(), player().currentTime]).toEqual([[1_400, false, false], 2]);
      act(() => result.current.showAt(0, true));
      expect(now()[0]).toBe(1_000);
    });

    it('leaves it out where the plain video shows, also half way through', () => {
      const { result, now, toggle } = openWithCard();
      toggle();
      wait(500);
      act(() => result.current.showCard(false));
      expect([now(), player().currentTime]).toEqual([[2_000, false, false], 2]);
      wait(5_000);
      expect(player().playing).toBe(false);
      toggle();
      expect(player().playing).toBe(true);
    });

    it('stops with the app, and with the screen', () => {
      const { toggle } = openWithCard();
      toggle();
      appGoes('background');
      wait(5_000);
      expect(player().playing).toBe(false);
      toggle();
      cleanup();
      wait(5_000);
      expect(player().playing).toBe(false);
    });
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
