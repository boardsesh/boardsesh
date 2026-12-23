// @vitest-environment jsdom
//
// The panel's re-snap when its box changes height (the keyboard). A search pick
// on the full-screen map springs to half while the keyboard is still up, then
// the keyboard closes: that panel glides to the new half, where a jump would be
// about 170 pt. The old finder's panel keeps its instant re-snap.
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useRef } from 'react';

type Spring = { springTo: number };
type TranslateY = number | Spring;

vi.mock('react-native', () => ({ useWindowDimensions: () => ({ width: 402, height: 874 }) }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 62, bottom: 34 }) }));
vi.mock('react-native-gesture-handler', () => {
  // Every builder method hands back the same chain.
  const chain: Record<string, unknown> = new Proxy({}, { get: () => () => chain });
  return { Gesture: { Pan: () => chain, Native: () => ({}) } };
});
vi.mock('react-native-reanimated', () => ({
  useSharedValue: <Value,>(initial: Value) => useRef({ value: initial }).current,
  withSpring: (target: number): Spring => ({ springTo: target }),
  useAnimatedStyle: (style: () => unknown) => style(),
  runOnJS: <Fn,>(fn: Fn) => fn,
}));
vi.mock('../../../theme/animations', () => ({ springs: { gentle: {} } }));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8 } }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));

const { useGymPanelGesture } = await import('../use-gym-panel-gesture');

const GEOMETRY = { lowVisible: 178, mediumFraction: 0.5, highGapBelowSafeTop: 60 };
const KEYBOARD = 336;

function translateYOf(style: unknown): TranslateY {
  return (style as { transform: [{ translateY: TranslateY }] }).transform[0].translateY;
}

function renderPanel(geometry?: typeof GEOMETRY) {
  return renderHook(({ availableHeight }) => useGymPanelGesture({ mapAvailable: true, geometry, availableHeight }), {
    initialProps: { availableHeight: 874 - KEYBOARD },
  });
}

describe('the panel when the keyboard closes', () => {
  it('glides the full-screen panel to the new half', () => {
    const { result, rerender } = renderPanel(GEOMETRY);
    act(() => result.current.snapTo('medium'));
    rerender({ availableHeight: 874 });
    rerender({ availableHeight: 874 });
    expect(translateYOf(result.current.panelAnimatedStyle)).toEqual({ springTo: 874 * 0.5 });
  });

  it("keeps the old finder's instant re-snap", () => {
    const { result, rerender } = renderPanel();
    act(() => result.current.snapTo('medium'));
    rerender({ availableHeight: 874 });
    rerender({ availableHeight: 874 });
    expect(typeof translateYOf(result.current.panelAnimatedStyle)).toBe('number');
  });
});
