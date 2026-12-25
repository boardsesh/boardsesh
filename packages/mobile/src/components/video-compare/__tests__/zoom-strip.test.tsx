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
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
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
  default: { View: ({ children }: { children?: ReactNode }) => <div>{children}</div> },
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
vi.mock('../use-strip-pan', () => ({
  SECOND: 60,
  useStripPan: ({ at, onSeek }: { at: number; onSeek: (to: number) => void }) => ({
    gesture: null,
    spot: { value: at * 60, get: () => at * 60 },
    goTo: onSeek,
  }),
}));

import { FRAME_SECONDS, frameSecondsOf, onFrame } from '../frames';
import { useTileStills } from '../use-tile-stills';
import { ZoomStrip } from '../ZoomStrip';

const still = (at: number) => ({ at });
function fakePlayer(load: (at: number) => Promise<unknown[]> = async (at) => [still(at)]) {
  const generateThumbnailsAsync = vi.fn(([at]: number[]) => load(at));
  return { player: { generateThumbnailsAsync } as unknown as VideoPlayer, generateThumbnailsAsync };
}
const PINS = [6, 12];
async function show(at: number, pins: readonly number[] = [], seconds = 20) {
  const onSeek = vi.fn<(to: number) => void>();
  const { player } = fakePlayer();
  const strip = (moment: number) => (
    <ZoomStrip
      name="Sam"
      player={player}
      seconds={seconds}
      aspect={1}
      flipped={false}
      at={moment}
      onStrip={() => () => {}}
      isBusy={false}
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

describe('ZoomStrip', () => {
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

describe('the picture on a strip', () => {
  it('is drawn around the line only, however long the video is', async () => {
    await show(300, [], 600);
    const stills = screen.getAllByTestId('still');
    // Three halves of 300 points on either side, in tiles of 56.
    expect(stills.length).toBeGreaterThan(14);
    expect(stills.length).toBeLessThan(20);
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

describe('the stills around the line', () => {
  type Reading = Parameters<typeof useTileStills>[0];
  const reading = (player: VideoPlayer, over: Partial<Reading> = {}): Reading => ({
    player,
    count: 20,
    tileSeconds: 1,
    last: 19.9,
    height: 56,
    middle: 5,
    reach: 2,
    paused: false,
    ...over,
  });
  const asked = (load: { mock: { calls: number[][][] } }) => load.mock.calls.map(([[at]]) => at);

  it('come one at a time, the nearest first, each as a new map', async () => {
    const waiting: ((frames: unknown[]) => void)[] = [];
    const { player, generateThumbnailsAsync } = fakePlayer(() => new Promise((resolve) => waiting.push(resolve)));
    const { result } = renderHook(() => useTileStills(reading(player)));
    expect(asked(generateThumbnailsAsync)).toEqual([5.5]);
    const before = result.current;
    await act(async () => waiting[0]([still(5.5)]));
    // The React Compiler would draw nothing for a map that changed in place.
    expect(result.current).not.toBe(before);
    expect([...result.current.keys()]).toEqual([5]);
    for (let next = 1; next < 5; next += 1) {
      await act(async () => waiting[next]([still(next)]));
    }
    expect(asked(generateThumbnailsAsync)).toEqual([5.5, 6.5, 4.5, 7.5, 3.5]);
  });

  it('ends with one of the last frame, not of a moment past it', async () => {
    const { player, generateThumbnailsAsync } = fakePlayer();
    renderHook(() => useTileStills(reading(player, { middle: 19, reach: 1, last: 19.2 })));
    await act(async () => {});
    expect(asked(generateThumbnailsAsync)).toEqual([19.2, 18.5]);
  });

  it('wait while a finger drags, then go on around the new place', async () => {
    const { player, generateThumbnailsAsync } = fakePlayer();
    const { rerender } = renderHook((over: Partial<Reading>) => useTileStills(reading(player, over)), {
      initialProps: { paused: true } as Partial<Reading>,
    });
    await act(async () => {});
    expect(generateThumbnailsAsync).not.toHaveBeenCalled();
    rerender({ paused: false, middle: 0, reach: 1 });
    await act(async () => {});
    expect(asked(generateThumbnailsAsync)).toEqual([0.5, 1.5]);
  });

  it('are still there the next time, except the ones far away', async () => {
    const { player, generateThumbnailsAsync } = fakePlayer();
    const { unmount } = renderHook(() => useTileStills(reading(player)));
    await act(async () => {});
    unmount();
    generateThumbnailsAsync.mockClear();
    const { result, rerender } = renderHook((over: Partial<Reading>) => useTileStills(reading(player, over)), {
      initialProps: {} as Partial<Reading>,
    });
    expect([...result.current.keys()]).toHaveLength(5);
    await act(async () => {});
    expect(generateThumbnailsAsync).not.toHaveBeenCalled();
    rerender({ middle: 15 });
    await act(async () => {});
    expect([...result.current.keys()].sort((one, other) => one - other)).toEqual([13, 14, 15, 16, 17]);
  });

  it('go on past one that can not be read', async () => {
    const { player } = fakePlayer(async (at) => (at === 5.5 ? Promise.reject(new Error('unreadable')) : [still(at)]));
    const { result } = renderHook(() => useTileStills(reading(player)));
    await act(async () => {});
    expect([...result.current.keys()]).toEqual([6, 4, 7, 3]);
  });

  it('stay away on a video that can not be read', async () => {
    const { player, generateThumbnailsAsync } = fakePlayer(() => Promise.reject(new Error('unreadable')));
    const { result } = renderHook(() => useTileStills(reading(player)));
    await act(async () => {});
    expect(result.current.size).toBe(0);
    expect(generateThumbnailsAsync).toHaveBeenCalledTimes(3);
  });
});

describe('a frame', () => {
  const lasts = (frameRate: number | null) => frameSecondsOf({ videoTrack: { frameRate } });
  it('lasts as long as the file says', () => {
    expect([lasts(25), lasts(60), lasts(240)]).toEqual([1 / 25, 1 / 60, 1 / 60]);
    expect([lasts(null), lasts(0), frameSecondsOf({})]).toEqual([FRAME_SECONDS, FRAME_SECONDS, FRAME_SECONDS]);
  });

  it('is stopped on in its middle, and stays the same one', () => {
    const middle = onFrame(10.01, 0.04);
    expect(middle).toBeCloseTo(10.02);
    expect(onFrame(middle, 0.04)).toBeCloseTo(10.02);
    // A frame that starts here, give or take a rounding error.
    expect(onFrame(3 * 0.1, 0.1)).toBeCloseTo(0.35);
    expect(onFrame(0.3 - 1e-12, 0.1)).toBeCloseTo(0.35);
  });
});
