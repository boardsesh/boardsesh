// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoPlayer } from 'expo-video';

const { phone } = vi.hoisted(() => ({ phone: { os: 'android', said: [] as string[] } }));

type Action = { nativeEvent: { actionName: string } };
type BoxProps = {
  children?: ReactNode;
  accessibilityLabel?: string;
  accessibilityValue?: { text: string };
  onAccessibilityAction?: (event: Action) => void;
  onLayout?: (event: unknown) => void;
};
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (words: string) => phone.said.push(words) },
  PixelRatio: { getPixelSizeForLayoutSize: (points: number) => points * 3 },
  Platform: {
    get OS() {
      return phone.os;
    },
    select: (choices: { default?: unknown }) => choices.default,
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  View: function View({ children, onLayout, accessibilityLabel, accessibilityValue, onAccessibilityAction }: BoxProps) {
    useEffect(() => onLayout?.({ nativeEvent: { layout: { width: 300 } } }), [onLayout]);
    const perform = (actionName: string) => onAccessibilityAction?.({ nativeEvent: { actionName } });
    return (
      <div aria-label={accessibilityLabel} data-value={accessibilityValue?.text}>
        {children}
        {onAccessibilityAction ? (
          <>
            <button onClick={() => perform('increment')}>swipe up</button>
            <button onClick={() => perform('decrement')}>swipe down</button>
          </>
        ) : null}
      </div>
    );
  },
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('./fake-reanimated')).reanimated,
  default: { View: () => null },
}));
vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('expo-image', () => ({ Image: () => <i data-testid="still" /> }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: Record<string, unknown> = {}) => [key, ...Object.values(values)].join(' '),
  }),
}));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../PressableSurface', () => ({
  PressableSurface: (props: {
    accessibilityLabel: string;
    onPress: () => void;
    onLongPress: () => void;
    onPressOut: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      onClick={props.onPress}
      onMouseDown={props.onLongPress}
      onMouseUp={props.onPressOut}
    />
  ),
}));
vi.mock('../use-scrub', () => ({ useScrub: () => null }));

import { FRAME_SECONDS } from '../frames';
import { useStripFrames } from '../use-strip-frames';
import { VideoStrip } from '../VideoStrip';

const still = (at: number) => ({ at });
function fakePlayer(load: (at: number) => Promise<unknown[]> = async (at) => [still(at)]) {
  const generateThumbnailsAsync = vi.fn(([at]: number[]) => load(at));
  return { player: { generateThumbnailsAsync } as unknown as VideoPlayer, generateThumbnailsAsync };
}
const PINS = [6, 12];
async function show(at: number, pins: readonly number[] = []) {
  const onSeek = vi.fn<(to: number) => void>();
  const { player } = fakePlayer();
  const strip = (moment: number) => (
    <VideoStrip
      name="Sam"
      player={player}
      seconds={20}
      aspect={1}
      flipped={false}
      at={moment}
      pins={pins}
      clashes={[]}
      onSeek={onSeek}
      onPin={() => {}}
      onHold={() => {}}
    />
  );
  const { rerender } = render(strip(at));
  await act(async () => {});
  return { onSeek, move: (to: number) => rerender(strip(to)) };
}

beforeEach(() => {
  Object.assign(phone, { os: 'ios', said: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('VideoStrip', () => {
  it('moves one frame per tap on an arrow, also when taps come faster than renders', async () => {
    const { onSeek } = await show(8);
    const forward = screen.getByLabelText('lineUp.frameForward Sam');
    fireEvent.click(forward);
    fireEvent.click(forward);
    expect(onSeek.mock.calls.map(([to]) => to)).toEqual([8 + FRAME_SECONDS, 8 + FRAME_SECONDS + FRAME_SECONDS]);
  });

  it('runs on while an arrow is held, up to the last frame', async () => {
    const { onSeek } = await show(20 - 2 * FRAME_SECONDS);
    vi.useFakeTimers();
    const forward = screen.getByLabelText('lineUp.frameForward Sam');
    fireEvent.mouseDown(forward);
    vi.advanceTimersByTime(1000);
    fireEvent.mouseUp(forward);
    const calls = onSeek.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    expect(onSeek.mock.lastCall?.[0]).toBeCloseTo(20 - FRAME_SECONDS);
    vi.advanceTimersByTime(1000);
    expect(onSeek).toHaveBeenCalledTimes(calls);
  });

  it('stops at the start', async () => {
    const { onSeek } = await show(0);
    fireEvent.click(screen.getByLabelText('lineUp.frameBack Sam'));
    expect(onSeek).toHaveBeenLastCalledWith(0);
  });

  it('says the new time on iOS, where VoiceOver would read the old one', async () => {
    const { onSeek } = await show(8);
    fireEvent.click(screen.getByText('swipe up'));
    expect(onSeek).toHaveBeenLastCalledWith(8.5);
    expect(phone.said).toEqual(['0:08.50']);
    expect(screen.getByLabelText('lineUp.moment Sam').dataset.value).toBeUndefined();
  });

  it('leaves that to the value on Android', async () => {
    phone.os = 'android';
    const { onSeek, move } = await show(8);
    fireEvent.click(screen.getByText('swipe down'));
    expect(onSeek).toHaveBeenLastCalledWith(7.5);
    move(7.5);
    expect(phone.said).toEqual([]);
    expect(screen.getByLabelText('lineUp.moment Sam').dataset.value).toBe('0:07.50');
  });
});

describe('the lined-up moves on a strip', () => {
  it('numbers them', async () => {
    await show(8, PINS);
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('says between which ones a moment is', async () => {
    phone.os = 'android';
    const { move } = await show(8, PINS);
    const value = () => screen.getByLabelText('lineUp.moment Sam').dataset.value;
    expect(value()).toBe('0:08.00, lineUp.afterMove 1');
    move(3);
    expect(value()).toBe('0:03.00, lineUp.beforeFirst');
    move(12);
    expect(value()).toBe('0:12.00, lineUp.onMove 2 2');
    move(13);
    expect(value()).toBe('0:13.00, lineUp.afterMove 2');
  });
});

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
