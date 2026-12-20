// @vitest-environment jsdom
import { createElement, isValidElement, type ReactElement } from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Where "My climbs" sits on step 1: the closed row under the tools when it
// fits, or "My climbs · N" in the action bar's status line when the row would
// push the board onto its floor (a route on the smallest phone).

vi.mock('../CreateMyClimbsShelf', () => ({
  CreateMyClimbsStatusLine: (props: { draftCount: number | null; onPress: () => void }) =>
    createElement('button', props),
}));

import { useCreateMyClimbsPlacement } from '../use-create-my-climbs-placement';
import type { CreatorMyClimbs } from '../use-creator-my-climbs';

type StatusLineProps = { draftCount: number | null; onPress: () => void };

/** iPhone SE 3, the smallest phone we support. */
const SE = { windowHeight: 667, insetTop: 20, insetBottom: 0 };
const PRO = { windowHeight: 874, insetTop: 62, insetBottom: 34 };

const toggle = vi.fn();
const scrollToEnd = vi.fn();
const scrollRef = { current: { scrollToEnd } };

function shelf(overrides: Partial<CreatorMyClimbs> = {}): CreatorMyClimbs {
  return {
    visible: true,
    draftCount: 2,
    entries: [],
    body: { kind: 'empty' },
    expanded: false,
    toggle,
    ...overrides,
  };
}

function place(model: CreatorMyClimbs, budget: typeof SE, showRouteTransport: boolean) {
  return renderHook(() => useCreateMyClimbsPlacement(model, { ...budget, showRouteTransport }, scrollRef)).result;
}

function statusLineProps(line: unknown): StatusLineProps {
  expect(isValidElement(line)).toBe(true);
  return (line as ReactElement<StatusLineProps>).props;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0);
    return 0;
  });
});

describe('useCreateMyClimbsPlacement', () => {
  it('reserves the closed row under the tools where it fits, with nothing in the status line', () => {
    expect(place(shelf(), PRO, true).current).toMatchObject({ myClimbsHeight: 52, statusLine: null });
    expect(place(shelf(), SE, false).current).toMatchObject({ myClimbsHeight: 52, statusLine: null });
  });

  it('reserves nothing signed out', () => {
    expect(place(shelf({ visible: false }), SE, true).current).toMatchObject({ myClimbsHeight: 0, statusLine: null });
  });

  it('moves "My climbs · N" into the status line on a route on the smallest phone', () => {
    const result = place(shelf(), SE, true);
    expect(result.current.myClimbsHeight).toBe(0);
    expect(statusLineProps(result.current.statusLine).draftCount).toBe(2);
  });

  it('opens the shelf from the status line, and scrolls once the open lays out', () => {
    const result = place(shelf(), SE, true);
    act(() => statusLineProps(result.current.statusLine).onPress());
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(scrollToEnd).not.toHaveBeenCalled();
    act(() => result.current.onLayout());
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  it('scrolls to an open shelf from the status line without closing it', () => {
    const result = place(shelf({ expanded: true }), SE, true);
    act(() => statusLineProps(result.current.statusLine).onPress());
    expect(toggle).not.toHaveBeenCalled();
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: true });
  });

  it('follows a list still loading, and stops once it has arrived', () => {
    let model = shelf({ body: { kind: 'loading' } });
    const { result, rerender } = renderHook(() =>
      useCreateMyClimbsPlacement(model, { ...PRO, showRouteTransport: false }, scrollRef),
    );
    act(() => result.current.onToggled(true));
    act(() => result.current.onLayout());
    model = shelf({ body: { kind: 'rows' } });
    rerender();
    act(() => result.current.onLayout());
    act(() => result.current.onLayout());
    expect(scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('never scrolls for a layout the climber did not ask for', () => {
    const result = place(shelf(), PRO, false);
    act(() => result.current.onLayout());
    expect(scrollToEnd).not.toHaveBeenCalled();
  });

  it('reserves the measured row height once the row lays out', () => {
    const result = place(shelf(), PRO, false);
    act(() => result.current.onRowHeight(60));
    expect(result.current.myClimbsHeight).toBe(68);
  });
});
