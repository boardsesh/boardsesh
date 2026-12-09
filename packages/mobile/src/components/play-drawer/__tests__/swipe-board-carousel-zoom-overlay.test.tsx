// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { GestureType } from 'react-native-gesture-handler';

// Issue #4279: the zoomed board's pan blocks the drawer's pull-down-to-dismiss
// Pan (see zoomed-pan-blocks-drawer-dismiss.test.ts). That relation is only safe
// because the detector carrying it is mounted ONLY while zoomed — at 1x there is
// no zoom-pan gesture in the tree, so nothing is holding the dismiss back and a
// downward drag still pulls the drawer away. Mount it unconditionally (the easy
// mistake) and pull-to-dismiss dies everywhere on the board.

type LayoutHandler = (event: { nativeEvent: { layout: { width: number; height: number } } }) => void;
type ViewProps = { children?: ReactNode; testID?: string; onLayout?: LayoutHandler };

// vi.mock factories are hoisted above module scope, so anything they close over
// has to be hoisted with them.
const { renderView, zoomState, recorded, zoomHookOptions } = vi.hoisted(() => {
  const recorded: { onLayout?: LayoutHandler } = {};
  return {
    recorded,
    zoomHookOptions: { current: null as { dismissRef?: unknown } | null },
    renderView: ({ children, testID, onLayout }: ViewProps) => {
      // The carousel bails out to a bare measuring container until onLayout has
      // reported a box, so a test has to hand it one before anything else mounts.
      if (testID === 'play-drawer-board-container') {
        recorded.onLayout = onLayout;
      }
      return createElement('div', { 'data-testid': testID }, children);
    },
    zoomState: { isZoomed: false },
  };
});

vi.mock('react-native', () => ({
  View: renderView,
  Pressable: ({ children }: ViewProps) => createElement('button', null, children),
  Text: ({ children }: ViewProps) => createElement('span', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  useWindowDimensions: () => ({ width: 390, height: 844 }),
  PixelRatio: { get: () => 2 },
  // The theme tokens the carousel imports resolve iOS system colours at module load.
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  PlatformColor: (name: string) => name,
}));

vi.mock('react-native-reanimated', async () => {
  const { useRef } = await import('react');
  return {
    default: { View: renderView },
    runOnUI: (worklet: (...args: unknown[]) => unknown) => worklet,
    useSharedValue: (initial: unknown) => {
      const ref = useRef<{ value: unknown } | null>(null);
      if (ref.current === null) {
        ref.current = { value: initial };
      }
      return ref.current;
    },
    useAnimatedStyle: (factory: () => unknown) => factory(),
    useDerivedValue: (factory: () => unknown) => ({ value: factory() }),
    useAnimatedReaction: () => {},
    withTiming: (toValue: unknown) => toValue,
    runOnJS:
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) =>
        fn(...args),
  };
});

// Each GestureDetector reports which gesture it was handed, so a test can tell
// the always-on pinch+swipe composition apart from the zoomed-only pan overlay.
vi.mock('react-native-gesture-handler', () => ({
  Gesture: { Simultaneous: (...parts: unknown[]) => ({ kind: 'simultaneous', parts }) },
  GestureDetector: ({ gesture, children }: { gesture: { kind?: string }; children?: ReactNode }) =>
    createElement('div', { 'data-testid': 'gesture-detector', 'data-gesture': gesture?.kind ?? 'unknown' }, children),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// The PNG board's still-wall swap reads it; the OS setting is not under test here.
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../BoardImageNative', () => ({
  BoardImageNative: ({ bareWall }: { bareWall?: boolean }) =>
    createElement('div', { 'data-testid': bareWall ? 'bare-wall' : 'board' }),
}));
vi.mock('../../../../modules/climb-overlay-gpu/src', () => ({
  climbOverlayGpuApiVersion: 5,
  NativeMotionClimbOverlayGPU: null,
}));
vi.mock('../../../lib/board-render-settings', () => ({
  useBoardRenderSettings: () => ({ settings: { mode: 'aura', boardsesh: { softDisc: false } } }),
}));
// Drawn siblings of the overlay; neither carries a gesture, so they stay stubs.
vi.mock('../../board-controls/ResetZoomButton', () => ({ ResetZoomButton: () => null }));
vi.mock('../UpcomingBoardPrefetch', () => ({ UpcomingBoardPrefetch: () => null }));
vi.mock('../use-carousel-gesture', () => ({
  useCarouselGesture: () => ({ gesture: { kind: 'swipe' } }),
}));

vi.mock('../use-zoom-pan-gesture', () => ({
  useZoomPanGesture: (options: { dismissRef?: unknown }) => {
    zoomHookOptions.current = options;
    return {
      pinchGesture: { kind: 'pinch' },
      zoomPanGesture: { kind: 'zoom-pan' },
      isZoomed: zoomState.isZoomed,
      isZoomedSV: { value: zoomState.isZoomed },
      isPinchingSV: { value: false },
      scaleSV: { value: 1 },
      translateXSV: { value: 0 },
      translateYSV: { value: 0 },
      containerWidthSV: { value: 390 },
      containerHeightSV: { value: 600 },
      resetZoom: () => {},
      animatedZoomStyle: {},
    };
  },
}));

import { SwipeBoardCarousel } from '../SwipeBoardCarousel';
import type { SwipePager } from '../use-swipe-pager';

const baseProps = {
  boardName: 'kilter' as const,
  boardRenderData: { boardWidth: 1080, boardHeight: 1920 },
  layoutId: 1,
  sizeId: 10,
  setIds: '1,20',
  currentFrames: 'p1145r15',
  nextFrames: null,
  prevFrames: null,
  mirrored: false,
  pager: {
    translateX: { value: 0 },
    isAnimating: { value: false },
    anchorPage: { value: 0 },
    flingDirection: { value: 0 },
    uiSteps: { value: 0 },
    jsState: { value: { center: 0, hasPrevious: false, hasNext: true, processedStep: 0 } },
    slideWidth: { value: 0 },
    stationaryMotion: { value: false },
    resetGeneration: { value: 0 },
    untoldStep: { value: 0 },
    tellUntoldStep: () => {},
    requestStep: () => {},
    stepRendered: () => {},
    setNavigation: () => {},
  } as unknown as SwipePager,
  centerPage: 0,
  canSwipeNext: true,
  canSwipePrevious: false,
  onSwipeNext: vi.fn(),
  onSwipePrevious: vi.fn(),
};

/** Report a measured board box, the way RN would once the flex box has laid out. */
function measure(): void {
  const onLayout = recorded.onLayout;
  if (!onLayout) {
    throw new Error('Carousel measurement container is missing');
  }
  act(() => onLayout({ nativeEvent: { layout: { width: 390, height: 600 } } }));
}

function mountedGestures(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[data-testid="gesture-detector"]')).map(
    (node) => node.getAttribute('data-gesture') ?? '',
  );
}

describe('SwipeBoardCarousel zoom-pan overlay mounting', () => {
  beforeEach(() => {
    zoomState.isZoomed = false;
    recorded.onLayout = undefined;
    zoomHookOptions.current = null;
  });

  it('mounts no zoom-pan detector at 1x, so pull-to-dismiss keeps the whole board', () => {
    const { container } = render(createElement(SwipeBoardCarousel, baseProps));
    measure();

    expect(mountedGestures(container)).toEqual(['simultaneous']);
  });

  it('mounts the zoom-pan detector once zoomed, so its block on the dismiss goes live', () => {
    zoomState.isZoomed = true;
    const { container } = render(createElement(SwipeBoardCarousel, baseProps));
    measure();

    expect(mountedGestures(container)).toContain('zoom-pan');
  });

  it('adds no gesture with the bare wall under the PNG board', async () => {
    const { container, findByTestId } = render(createElement(SwipeBoardCarousel, baseProps));
    measure();
    // The bare wall mounts a frame after the neighbours.
    await findByTestId('bare-wall');

    expect(mountedGestures(container)).toEqual(['simultaneous']);
  });

  it('passes the exact dismiss ref into the zoom hook without changing 1x composition', () => {
    const dismissRef = { current: undefined as GestureType | undefined };
    const { container } = render(createElement(SwipeBoardCarousel, { ...baseProps, dismissRef }));
    measure();

    expect(zoomHookOptions.current?.dismissRef).toBe(dismissRef);
    expect(mountedGestures(container)).toEqual(['simultaneous']);
  });
});
