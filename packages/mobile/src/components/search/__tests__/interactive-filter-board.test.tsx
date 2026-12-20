// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import type { BoardHoldTarget } from '../../../lib/create-board-holds';

// Controls the mocked zoom hook so each test can assert the zoomed-only chrome
// (pan overlay + reset button) without driving real gestures.
const zoomState = vi.hoisted(() => ({
  isZoomed: false,
  resetZoom: vi.fn(),
  scaleSV: { value: 1 },
  translateXSV: { value: 0 },
  translateYSV: { value: 0 },
  containerWidthSV: { value: 400 },
  containerHeightSV: { value: 500 },
  viewportWidthSV: { value: 400 },
  viewportHeightSV: { value: 500 },
  viewportOffsetXSV: { value: 0 },
  viewportOffsetYSV: { value: 0 },
  lastOptions: null as Record<string, unknown> | null,
}));

type ChildrenProps = { children?: ReactNode };
type StyleProps = ChildrenProps & { style?: unknown };

/** A flattened style as a data attribute, so a test can read a view's box. */
function styleAttribute(style: unknown): string {
  const flatten = (value: unknown): Record<string, unknown> => {
    if (Array.isArray(value)) {
      return Object.assign({}, ...value.map(flatten));
    } else {
      if (value && typeof value === 'object') {
        return value as Record<string, unknown>;
      } else {
        return {};
      }
    }
  };
  return JSON.stringify(flatten(style));
}

vi.mock('react-native', () => ({
  View: ({ children, style }: StyleProps) => createElement('div', { 'data-style': styleAttribute(style) }, children),
  Pressable: ({ children, onPress }: StyleProps & { onPress?: () => void }) =>
    createElement('button', { 'data-pressable': 'true', onClick: onPress }, children),
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    absoluteFill: { position: 'absolute' },
  },
}));

vi.mock('react-native-reanimated', () => ({
  // Animated.View → plain div; the zoom style is irrelevant to behaviour here.
  default: {
    View: ({ children, style }: StyleProps) =>
      createElement('div', { 'data-animated': 'true', 'data-style': styleAttribute(style) }, children),
  },
  runOnJS: (handler: (...args: unknown[]) => unknown) => handler,
  // Evaluated once: enough to show what the board hands its overlays.
  useDerivedValue: (updater: () => unknown) => ({ value: updater(), derived: true }),
}));

vi.mock('../../board-controls/ResetZoomButton', () => ({
  ResetZoomButton: ({ onPress }: { onPress?: () => void }) =>
    createElement('button', { 'data-reset-zoom': 'true', onClick: onPress }),
}));

vi.mock('react-native-gesture-handler', () => {
  const createGesture = () => {
    const gesture = {
      maxDuration: () => gesture,
      maxDistance: () => gesture,
      minDuration: () => gesture,
      onStart: () => gesture,
      simultaneousWithExternalGesture: () => gesture,
    };
    return gesture;
  };
  return {
    Gesture: {
      Tap: createGesture,
      LongPress: createGesture,
      Exclusive: (...gestures: unknown[]) => ({ gestures }),
      Race: (...gestures: unknown[]) => ({ gestures }),
    },
    GestureDetector: ({ children, gesture }: ChildrenProps & { gesture?: { zoomedPanOverlay?: boolean } }) =>
      createElement(
        'div',
        { 'data-gesture': 'true', 'data-zoom-pan': gesture?.zoomedPanOverlay ? 'true' : undefined },
        children,
      ),
  };
});

vi.mock('../../play-drawer/use-zoom-pan-gesture', () => ({
  useZoomPanGesture: (options: Record<string, unknown>) => {
    zoomState.lastOptions = options;
    return {
      pinchGesture: {},
      zoomPanGesture: {},
      isZoomed: zoomState.isZoomed,
      resetZoom: zoomState.resetZoom,
      animatedZoomStyle: {},
      // The transform shared values the board forwards through
      // FilterBoardTransformContext. Stand-ins, not real shared values — the
      // renderAboveBoard tests only assert they reach the overlay.
      scaleSV: zoomState.scaleSV,
      translateXSV: zoomState.translateXSV,
      translateYSV: zoomState.translateYSV,
      containerWidthSV: zoomState.containerWidthSV,
      containerHeightSV: zoomState.containerHeightSV,
      viewportWidthSV: zoomState.viewportWidthSV,
      viewportHeightSV: zoomState.viewportHeightSV,
      viewportOffsetXSV: zoomState.viewportOffsetXSV,
      viewportOffsetYSV: zoomState.viewportOffsetYSV,
    };
  },
}));

// The composed overlay gesture is exercised by holdLayout unit tests + device
// QA; here we only assert the zoomed chrome, so return a placeholder gesture.
vi.mock('../../create-climb/use-zoomed-hold-tap-gesture', () => ({
  useZoomedHoldTapGesture: () => ({ zoomedPanOverlay: true }),
  PAN_ACTIVATION_OFFSET: 8,
}));

// The at-rest overlay's arbitration is covered by use-rest-hold-tap-gesture's
// own tests; here we only assert this board wires it (and stops relying on the
// per-hold detectors).
const restTapCalls = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('../../create-climb/use-rest-hold-tap-gesture', () => ({
  useRestHoldTapGesture: (options: Record<string, unknown>) => {
    restTapCalls.push(options);
    return options.onTap ? { composed: 'race' } : null;
  },
}));

vi.mock('../../BoardImageNative', () => ({
  BoardImageNative: () => createElement('div', { 'data-board-image': 'true' }),
}));

// SearchHoldFilterRings is covered by its own test; stub it so this test only
// exercises the InteractiveFilterBoard composition + tap routing.
vi.mock('../SearchHoldFilterRings', () => ({
  SearchHoldFilterRings: () => createElement('div', { 'data-rings': 'true' }),
}));

vi.mock('../../Text', () => ({
  Text: ({ children }: ChildrenProps) => createElement('span', null, children),
}));

vi.mock('../../../theme/tokens', () => ({
  overlays: { scrim: 'rgba(0,0,0,0.6)', onScrim: '#FFF' },
  spacing: { 1: 4, 2: 8, 3: 12, 4: 16 },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { InteractiveFilterBoard, type FilterBoardControls } from '../InteractiveFilterBoard';

const holdTargets: BoardHoldTarget[] = [
  { id: 10, cx: 100, cy: 100, r: 20 },
  { id: 20, cx: 200, cy: 200, r: 20 },
];

type Overrides = {
  holdsFilter?: HoldsFilter;
  activeHoldId?: number | null;
  onHoldTap?: (id: number) => void;
  controlRef?: { current: FilterBoardControls | null };
};

function renderBoard(overrides: Overrides = {}) {
  const onHoldTap = overrides.onHoldTap ?? vi.fn();
  const result = render(
    <InteractiveFilterBoard
      boardName="kilter"
      layoutId={1}
      sizeId={10}
      setIds="1,2"
      boardWidth={1000}
      boardHeight={1000}
      holdTargets={holdTargets}
      holdsFilter={overrides.holdsFilter ?? {}}
      activeHoldId={overrides.activeHoldId ?? null}
      onHoldTap={onHoldTap}
      renderWidth={400}
      renderHeight={500}
      controlRef={overrides.controlRef}
    />,
  );
  return { ...result, onHoldTap };
}

describe('InteractiveFilterBoard', () => {
  beforeEach(() => {
    zoomState.isZoomed = false;
    zoomState.translateXSV.value = 0;
    zoomState.translateYSV.value = 0;
    zoomState.viewportOffsetXSV.value = 0;
    zoomState.viewportOffsetYSV.value = 0;
    zoomState.lastOptions = null;
    zoomState.resetZoom.mockClear();
    restTapCalls.length = 0;
  });

  it('renders the board image and filter rings, with no per-hold dots', () => {
    const { container } = renderBoard();
    expect(container.querySelector('[data-board-image="true"]')).not.toBeNull();
    expect(container.querySelector('[data-rings="true"]')).not.toBeNull();
    // The round discoverability dots are gone; the board photo is the target.
    expect(container.querySelectorAll('[data-hold-id]').length).toBe(0);
  });

  it('arbitrates at-rest taps through the nearest-hold overlay, not per-hold z-order', () => {
    const { onHoldTap } = renderBoard();
    // Nothing is mounted per hold, so nothing under the overlay hit-tests and
    // z-order can't decide the winner any more (#4496).
    const restOptions = restTapCalls.at(-1);
    expect(restOptions?.onTap).toBe(onHoldTap);
    // One hit circle per hold, so the overlay can resolve by distance.
    expect(restOptions?.hitTargets).toHaveLength(holdTargets.length);
    expect(restOptions?.pinchRef).toBeDefined();
  });

  it('shows no reset control while not zoomed', () => {
    const { container } = renderBoard();
    expect(container.querySelector('[data-reset-zoom="true"]')).toBeNull();
  });

  it('shows one while zoomed, and pressing it resets', () => {
    // It lives INSIDE the pan overlay so a drag starting on it still pans the
    // board — the corner it sits in is where the panning thumb rests.
    zoomState.isZoomed = true;
    const { container } = renderBoard();
    const control = container.querySelector('[data-reset-zoom="true"]') as HTMLButtonElement;
    expect(control).toBeTruthy();

    control.click();
    expect(zoomState.resetZoom).toHaveBeenCalledTimes(1);
  });

  it('exposes resetZoom through controlRef for callers that drive the zoom', () => {
    const controlRef = { current: null as FilterBoardControls | null };
    renderBoard({ controlRef });
    controlRef.current?.resetZoom();
    expect(zoomState.resetZoom).toHaveBeenCalledTimes(1);
  });

  it('renders an active highlight when a hold is active', () => {
    // The highlight is built only when activeHoldId resolves to a known hold;
    // an unknown id yields none, so the known id mounts exactly one more node.
    const unknown = renderBoard({ activeHoldId: 999 });
    const unknownCount = unknown.container.querySelectorAll('*').length;
    expect(unknown.container.querySelector('[data-board-image="true"]')).not.toBeNull();
    unknown.unmount();

    const known = renderBoard({ activeHoldId: 10 });
    expect(known.container.querySelectorAll('*').length).toBe(unknownCount + 1);
  });
  it('does not render an above-board overlay unless one is asked for', () => {
    const { container } = renderBoard();
    expect(container.querySelector('[data-above-board="true"]')).toBeNull();
  });

  it('renders renderAboveBoard and hands it the full zoom transform', () => {
    const seen: Record<string, unknown>[] = [];
    const { container } = render(
      <InteractiveFilterBoard
        boardName="kilter"
        layoutId={1}
        sizeId={10}
        setIds="1,2"
        boardWidth={1000}
        boardHeight={1000}
        holdTargets={holdTargets}
        renderWidth={400}
        renderHeight={500}
        renderAboveBoard={(context) => {
          seen.push(context as unknown as Record<string, unknown>);
          return <div data-above-board="true" />;
        }}
      />,
    );
    expect(container.querySelector('[data-above-board="true"]')).not.toBeNull();
    const context = seen[0];
    expect(context.scaleSV).toBe(zoomState.scaleSV);
    expect(context.translateXSV).toBe(zoomState.translateXSV);
    expect(context.translateYSV).toBe(zoomState.translateYSV);
    expect(context.containerWidthSV).toBe(zoomState.containerWidthSV);
    expect(context.containerHeightSV).toBe(zoomState.containerHeightSV);
  });
  it('nests renderAboveBoard inside the pan detector while zoomed, so declined touches fall through', () => {
    // RNGH offers a declined touch to ANCESTORS, never to siblings drawn
    // underneath. If the overlay were a sibling of the pan layer, a finger the
    // outline editor's draw surface fails would reach nothing and one-finger
    // panning would be dead while a hold is selected.
    zoomState.isZoomed = true;
    const { container } = render(
      <InteractiveFilterBoard
        boardName="kilter"
        layoutId={1}
        sizeId={10}
        setIds="1,2"
        boardWidth={1000}
        boardHeight={1000}
        holdTargets={holdTargets}
        renderWidth={400}
        renderHeight={500}
        renderAboveBoard={() => <div data-above-board="true" />}
      />,
    );
    const panDetector = container.querySelector('[data-zoom-pan="true"]');
    expect(panDetector).not.toBeNull();
    expect(panDetector?.querySelector('[data-above-board="true"]')).not.toBeNull();
  });

  it('hands renderAboveBoard a pinchRef so overlays relate to the pinch instead of mounting it', () => {
    // Composing the board's pinch INSTANCE into a second GestureDetector throws
    // "Handler with tag N already exists" in RNGH 2.32 — the ref is the safe
    // handle for simultaneousWithExternalGesture.
    const seen: Record<string, unknown>[] = [];
    render(
      <InteractiveFilterBoard
        boardName="kilter"
        layoutId={1}
        sizeId={10}
        setIds="1,2"
        boardWidth={1000}
        boardHeight={1000}
        holdTargets={holdTargets}
        renderWidth={400}
        renderHeight={500}
        renderAboveBoard={(context) => {
          seen.push(context as unknown as Record<string, unknown>);
          return null;
        }}
      />,
    );
    expect(seen[0].pinchRef).toBeDefined();
  });

  it('passes no viewport to the zoom hook unless one is asked for', () => {
    renderBoard();
    expect(zoomState.lastOptions?.viewport).toBeUndefined();
  });

  describe('with a viewport (the spray hold editor)', () => {
    const viewport = {
      width: 390,
      height: 844,
      offsetX: 0,
      offsetY: 162,
      bandStartX: 0,
      bandEndX: 390,
      bandStartY: 0,
      bandEndY: 720,
    };

    function renderInViewport(onContext: (context: Record<string, unknown>) => void) {
      return render(
        <InteractiveFilterBoard
          boardName="kilter"
          layoutId={1}
          sizeId={10}
          setIds="1,2"
          boardWidth={1000}
          boardHeight={1000}
          holdTargets={holdTargets}
          renderWidth={390}
          renderHeight={520}
          viewport={viewport}
          renderInTransform={() => <div data-in-transform="true" />}
          renderAboveBoard={(context) => {
            onContext(context as unknown as Record<string, unknown>);
            return <div data-above-board="true" />;
          }}
        />,
      );
    }

    it('hands the viewport to the zoom hook', () => {
      renderInViewport(() => {});
      expect(zoomState.lastOptions?.viewport).toBe(viewport);
    });

    it('sizes the clip to the viewport and places the board at its offset, render-box sized', () => {
      const { container } = renderInViewport(() => {});
      const styles = [...container.querySelectorAll('[data-style]')].map((node) =>
        JSON.parse(node.getAttribute('data-style') ?? '{}'),
      );
      expect(styles.some((style) => style.width === 390 && style.height === 844 && style.overflow === 'hidden')).toBe(
        true,
      );
      // The photo layer and the in-transform overlay layer: both at the offset.
      const boardBoxes = styles.filter(
        (style) => style.position === 'absolute' && style.top === 162 && style.width === 390 && style.height === 520,
      );
      expect(boardBoxes).toHaveLength(2);
    });

    it('hands overlays the translate with the board offset folded in, and the viewport size', () => {
      zoomState.translateXSV.value = -40;
      zoomState.translateYSV.value = 25;
      zoomState.viewportOffsetXSV.value = 0;
      zoomState.viewportOffsetYSV.value = 162;
      const seen: Record<string, unknown>[] = [];
      renderInViewport((context) => seen.push(context));
      const context = seen[0];
      expect((context.translateXSV as { value: number }).value).toBe(-40);
      expect((context.translateYSV as { value: number }).value).toBe(187);
      expect(context.translateYSV).not.toBe(zoomState.translateYSV);
      // The transform's centre is still the render box's.
      expect(context.containerWidthSV).toBe(zoomState.containerWidthSV);
      expect(context.viewportWidthSV).toBe(zoomState.viewportWidthSV);
      expect(context.viewportHeightSV).toBe(zoomState.viewportHeightSV);
    });

    it('keeps the reset control inside the pan overlay, which fills the viewport', () => {
      zoomState.isZoomed = true;
      const { container } = renderInViewport(() => {});
      const panDetector = container.querySelector('[data-zoom-pan="true"]');
      expect(panDetector?.querySelector('[data-reset-zoom="true"]')).not.toBeNull();
      expect(panDetector?.querySelector('[data-above-board="true"]')).not.toBeNull();
    });
  });
});
