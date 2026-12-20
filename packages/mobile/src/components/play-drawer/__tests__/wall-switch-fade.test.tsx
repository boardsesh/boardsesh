// @vitest-environment jsdom
// After Switch to {board} (#8510) the wall button's label cross-fades to what
// the new board offers: the old row drawn over the new one, fading out over
// `timing.fast`. Reduce Motion swaps at once, and no other change of state fades.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

type Children = { children?: ReactNode };

const timingCtrl = vi.hoisted(() => ({
  runs: [] as { to: number; duration: number; done?: (finished: boolean) => void }[],
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('react-native-reanimated', () => ({
  default: {
    View: ({ children, testID }: Children & { testID?: string }) =>
      createElement('div', { 'data-testid': testID }, children),
  },
  cancelAnimation: () => {},
  runOnJS:
    <Args extends unknown[]>(fn: (...args: Args) => void) =>
    (...args: Args) =>
      fn(...args),
  useAnimatedStyle: (factory: () => unknown) => factory(),
  useSharedValue: (initial: number) => ({ value: initial }),
  withTiming: (to: number, config: { duration: number }, done?: (finished: boolean) => void) => {
    timingCtrl.runs.push({ to, duration: config.duration, done });
    return to;
  },
}));

import { act } from '@testing-library/react';
import { WallSwitchFade } from '../WallSwitchFade';
import type { WallControlState } from '../wall-control';

afterEach(() => {
  cleanup();
  timingCtrl.runs = [];
});

function fade(state: WallControlState, label: string, reduceMotion = false) {
  return createElement(WallSwitchFade, {
    state,
    label,
    reduceMotion,
    gap: 8,
    outgoingRowStyle: null,
    renderOutgoing: (outgoingLabel: string) => createElement('span', { 'data-outgoing': outgoingLabel }),
    children: createElement('span', { 'data-resting': label }),
  });
}

describe('WallSwitchFade', () => {
  it('lays the Switch to {board} row over the new label and fades it out over 150 ms', () => {
    const view = render(fade('switch_board', 'Switch to Spray wall'));
    expect(view.queryByTestId('play-drawer-wall-control-switched')).toBeNull();

    view.rerender(fade('connect', 'Put on board'));
    expect(view.getByTestId('play-drawer-wall-control-switched').textContent).toBe('');
    expect(view.container.querySelector('[data-outgoing]')?.getAttribute('data-outgoing')).toBe('Switch to Spray wall');
    expect(view.container.querySelector('[data-resting]')?.getAttribute('data-resting')).toBe('Put on board');
    expect(timingCtrl.runs).toEqual([expect.objectContaining({ to: 1, duration: 150 })]);

    // The fade ends: the copy goes.
    act(() => timingCtrl.runs[0]?.done?.(true));
    expect(view.queryByTestId('play-drawer-wall-control-switched')).toBeNull();
  });

  it('swaps at once under Reduce Motion', () => {
    const view = render(fade('switch_board', 'Switch to Spray wall', true));
    view.rerender(fade('connect', 'Put on board', true));
    expect(view.queryByTestId('play-drawer-wall-control-switched')).toBeNull();
    expect(timingCtrl.runs).toEqual([]);
  });

  it('fades nothing else: a connect lighting a climb, or swiping onto another board climb', () => {
    const view = render(fade('connect', 'Put on board'));
    view.rerender(fade('lit', 'Disconnect board'));
    view.rerender(fade('switch_board', 'Switch to Spray wall'));
    expect(view.queryByTestId('play-drawer-wall-control-switched')).toBeNull();
    expect(timingCtrl.runs).toEqual([]);
  });
});
