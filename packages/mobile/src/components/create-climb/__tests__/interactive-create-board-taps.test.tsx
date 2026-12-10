// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { BoardHoldTarget } from '../../../lib/create-board-holds';

// What this test is about: which gesture surface the create board mounts at each
// zoom level, and what it hands that surface. The overlays' own arbitration is
// covered by use-rest-hold-tap-gesture / use-zoomed-hold-tap-gesture.

const zoomState = vi.hoisted(() => ({ isZoomed: false, resetZoom: vi.fn() }));
const restTapCalls = vi.hoisted(() => [] as Record<string, unknown>[]);
const zoomedTapCalls = vi.hoisted(() => [] as Record<string, unknown>[]);

type ChildrenProps = { children?: ReactNode };

vi.mock('react-native', () => ({
  View: ({ children }: ChildrenProps) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: { position: 'absolute' } },
  PixelRatio: { get: () => 3 },
}));

vi.mock('react-native-reanimated', () => ({
  useDerivedValue: (factory: () => unknown) => ({
    get value() {
      return factory();
    },
  }),
  default: { View: ({ children }: ChildrenProps) => createElement('div', { 'data-animated': 'true' }, children) },
}));

vi.mock('react-native-gesture-handler', () => ({
  GestureDetector: ({ children }: ChildrenProps) => createElement('div', { 'data-gesture': 'true' }, children),
  GestureHandlerRootView: ({ children }: ChildrenProps) => createElement('div', { 'data-rngh-root': 'true' }, children),
}));

vi.mock('../../play-drawer/use-zoom-pan-gesture', () => ({
  useZoomPanGesture: () => ({
    pinchGesture: {},
    zoomPanGesture: {},
    isZoomed: zoomState.isZoomed,
    isPinchingSV: { value: false },
    scaleSV: { value: 1 },
    translateXSV: { value: 0 },
    translateYSV: { value: 0 },
    containerWidthSV: { value: 300 },
    containerHeightSV: { value: 400 },
    resetZoom: zoomState.resetZoom,
    animatedZoomStyle: {},
  }),
}));

vi.mock('../use-rest-hold-tap-gesture', () => ({
  useRestHoldTapGesture: (options: Record<string, unknown>) => {
    restTapCalls.push(options);
    return options.onTap ? { composed: 'race' } : null;
  },
}));
vi.mock('../use-zoomed-hold-tap-gesture', () => ({
  useZoomedHoldTapGesture: (options: Record<string, unknown>) => {
    zoomedTapCalls.push(options);
    return { composed: 'zoomed' };
  },
  PAN_ACTIVATION_OFFSET: 8,
}));

// Renders its under-overlay slot, so anything the board ever draws per hold
// under the rendered holds shows up in this suite.
vi.mock('../../BoardImageNative', () => ({
  BoardImageNative: ({ underOverlay }: { underOverlay?: ReactNode }) =>
    createElement('div', { 'data-board-image': 'true' }, underOverlay),
}));
// Stubbed so the suite doesn't pull the real Icon (and @expo/vector-icons' Flow
// source) in through the board's zoomed chrome.
vi.mock('../../board-controls/ResetZoomButton', () => ({
  ResetZoomButton: ({ onPress }: { onPress?: () => void }) =>
    createElement('button', { 'data-reset-zoom': 'true', onClick: onPress }),
}));
vi.mock('../PaintedHoldsLayer', () => ({
  PaintedHoldsLayer: () => createElement('div', { 'data-painted': 'true' }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 2: 8 } }));

import { InteractiveCreateBoard } from '../InteractiveCreateBoard';
import { resolveHoldAtPoint, type HoldHitTarget } from '../holdLayout';

const holdTargets: BoardHoldTarget[] = [
  { id: 10, cx: 100, cy: 100, r: 20 },
  { id: 20, cx: 120, cy: 100, r: 8 },
];

function renderBoard(
  onPaint = vi.fn(),
  onLongPressHold = vi.fn(),
  ghosts?: { ghostTargets: BoardHoldTarget[]; onGhostPress: (lostHoldId: number) => void },
) {
  const result = render(
    <InteractiveCreateBoard
      frames="p1r12"
      boardName="kilter"
      layoutId={1}
      sizeId={10}
      setIds="1,2"
      boardWidth={1000}
      boardHeight={1000}
      holdTargets={holdTargets}
      litUpHoldsMap={{}}
      onPaint={onPaint}
      onLongPressHold={onLongPressHold}
      renderWidth={300}
      renderHeight={400}
      ghostTargets={ghosts?.ghostTargets}
      onGhostPress={ghosts?.onGhostPress}
    />,
  );
  return { ...result, onPaint, onLongPressHold };
}

describe('InteractiveCreateBoard hold taps', () => {
  beforeEach(() => {
    zoomState.isZoomed = false;
    zoomState.resetZoom.mockClear();
    restTapCalls.length = 0;
    zoomedTapCalls.length = 0;
  });

  it('mounts nothing per hold, so nothing competes with the overlay', () => {
    // A per-hold layer used to sit here with one inflated square per hold
    // (max(ringDiameter * 1.6, 44) px). They overlap at fit-to-screen and
    // overlapping siblings resolve by z-order, so the last hold in the list won
    // every touch inside its square (#4496). The dots that followed are gone
    // too: the board image's under-overlay slot is empty.
    const { container } = renderBoard();
    const boardImage = container.querySelector('[data-board-image="true"]');
    expect(boardImage).not.toBeNull();
    expect(boardImage?.childElementCount).toBe(0);
  });

  it('forwards a long-pressed hold location to its native role popover at every zoom', () => {
    const { onLongPressHold } = renderBoard();
    const anchor = { x: 220, y: 360 };
    for (const options of [restTapCalls.at(-1), zoomedTapCalls.at(-1)]) {
      (options?.onLongPress as (holdId: number, point: { x: number; y: number }) => void)(20, anchor);
    }
    expect(onLongPressHold).toHaveBeenCalledTimes(2);
    expect(onLongPressHold).toHaveBeenNthCalledWith(1, 20, anchor);
    expect(onLongPressHold).toHaveBeenNthCalledWith(2, 20, anchor);
  });

  it('feeds the at-rest overlay one hit circle per hold plus both hold handlers', () => {
    const { onPaint, onLongPressHold } = renderBoard();
    const restOptions = restTapCalls.at(-1);
    (restOptions?.onTap as (holdId: number) => void)(10);
    (restOptions?.onLongPress as (holdId: number) => void)(20);
    expect(onPaint).toHaveBeenCalledWith(10);
    expect(onLongPressHold).toHaveBeenCalledWith(20);
    expect(restOptions?.hitTargets).toHaveLength(holdTargets.length);
    // Same circles the zoomed overlay resolves against, so both zoom levels
    // agree on which hold a point belongs to.
    expect(zoomedTapCalls.at(-1)?.hitTargets).toBe(restOptions?.hitTargets);
    // The pinch relation is what keeps a two-finger zoom alive while a finger
    // rests on the overlay.
    expect(restOptions?.pinchRef).toBeDefined();
    expect(restOptions?.isPinchingSV).toBeDefined();
  });

  it("adds a remix's grey rings to the hit circles and sends their taps to onGhostPress", () => {
    const onGhostPress = vi.fn();
    const { onPaint, onLongPressHold } = renderBoard(vi.fn(), vi.fn(), {
      ghostTargets: [{ id: 99, cx: 300, cy: 300, r: 10 }],
      onGhostPress,
    });
    const restOptions = restTapCalls.at(-1);
    expect(restOptions?.hitTargets).toHaveLength(holdTargets.length + 1);
    (restOptions?.onTap as (holdId: number) => void)(99);
    (restOptions?.onLongPress as (holdId: number) => void)(99);
    expect(onGhostPress).toHaveBeenCalledTimes(2);
    expect(onPaint).not.toHaveBeenCalled();
    expect(onLongPressHold).not.toHaveBeenCalled();
    // A live hold still paints.
    (zoomedTapCalls.at(-1)?.onTap as (holdId: number) => void)(10);
    expect(onPaint).toHaveBeenCalledWith(10);
  });

  // A ring often sits exactly under the live hold that replaced it (a resize or
  // a traced outline keeps the centre). The tap must take the ring away rather
  // than paint the hold, or the ring could never be dismissed and Save would
  // never come back.
  it('gives a ring under a live hold the first tap, and the hold the next one', () => {
    const onGhostPress = vi.fn();
    const ghost = { id: 99, cx: 120, cy: 100, r: 8 };
    const withRing = renderBoard(vi.fn(), vi.fn(), { ghostTargets: [ghost], onGhostPress });
    const ringTargets = restTapCalls.at(-1)?.hitTargets as HoldHitTarget[];
    const live = ringTargets.find((target) => target.holdId === 20);
    if (!live) {
      throw new Error('live hold 20 has no hit target');
    }
    const tapRing = resolveHoldAtPoint(live.x, live.y, ringTargets);
    expect(tapRing).toBe(99);
    (restTapCalls.at(-1)?.onTap as (holdId: number) => void)(tapRing as number);
    expect(onGhostPress).toHaveBeenCalledExactlyOnceWith(99);
    expect(withRing.onPaint).not.toHaveBeenCalled();
    withRing.unmount();

    // The ring is gone; the same spot now paints the live hold.
    const withoutRing = renderBoard(vi.fn(), vi.fn(), { ghostTargets: [], onGhostPress });
    const liveTargets = restTapCalls.at(-1)?.hitTargets as HoldHitTarget[];
    const tapHold = resolveHoldAtPoint(live.x, live.y, liveTargets);
    expect(tapHold).toBe(20);
    (restTapCalls.at(-1)?.onTap as (holdId: number) => void)(tapHold as number);
    expect(withoutRing.onPaint).toHaveBeenCalledExactlyOnceWith(20);
  });

  it('swaps the at-rest overlay for the pan overlay once zoomed', () => {
    const notZoomed = renderBoard();
    // No reset button at rest — it mounts with the pan overlay.
    expect(notZoomed.container.querySelectorAll('[data-reset-zoom="true"]').length).toBe(0);
    const restCount = notZoomed.container.querySelectorAll('[data-gesture="true"]').length;
    notZoomed.unmount();

    zoomState.isZoomed = true;
    const zoomed = renderBoard();
    expect(zoomed.container.querySelectorAll('[data-reset-zoom="true"]').length).toBe(1);
    // Still one overlay: the zoomed pan replaces the at-rest tap surface rather
    // than stacking on top of it.
    expect(zoomed.container.querySelectorAll('[data-gesture="true"]').length).toBe(restCount);
  });
});
