// @vitest-environment jsdom
import { createElement, useReducer } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeBoardPillViewProps } from '../HomeBoardPillView';

// The pill on the real shortcut hook, so the routes below are the ones the app opens.

const KILTER = {
  uuid: 'board-1',
  name: 'Kilter 12×12',
  boardType: 'kilter',
  gymName: 'Blochaus',
  layoutId: 1,
  sizeId: 10,
  angle: 40,
};
const phone = vi.hoisted(() => ({
  homeBoard: null as object | null,
  myBoards: [] as object[],
  isResolving: false,
  activeBoard: null as object | null,
  isBoardError: false,
  isFocused: true,
  /** Nothing tells the pill of a change to these: it is drawn again by hand. */
  redraw: (): void => {},
}));
const taps = vi.hoisted(() => ({ push: vi.fn(), track: vi.fn(), refetch: vi.fn(), haptic: vi.fn() }));

vi.mock('expo-router', () => ({
  useRouter: () => ({ push: taps.push, navigate: vi.fn() }),
  useIsFocused: () => {
    const [, redraw] = useReducer((count: number) => count + 1, 0);
    phone.redraw = redraw;
    return phone.isFocused;
  },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../../lib/analytics', () => ({ track: taps.track }));
vi.mock('../../../../lib/haptics', () => ({ hapticLight: taps.haptic }));
vi.mock('../../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));
vi.mock('../../../../lib/graphql/hooks/use-home-board', () => ({
  useHomeBoard: () => ({ board: phone.homeBoard, boards: phone.myBoards, isResolving: phone.isResolving }),
}));
vi.mock('../../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: phone.isBoardError ? undefined : phone.activeBoard,
    isSuccess: !phone.isBoardError,
    isError: phone.isBoardError,
    refetch: taps.refetch,
  }),
}));
vi.mock('../HomeBoardPillView', () => ({
  HomeBoardPillView: ({ state, board, isExpanded, onPress }: HomeBoardPillViewProps) =>
    createElement(
      'button',
      { onClick: onPress, 'data-drawn': String(!!board), 'aria-expanded': isExpanded },
      JSON.stringify(state.kind === 'board' ? state.summary : state.kind),
    ),
}));

import { NativeHeaderActionContext } from '../../../chrome/native-header-action-context';
import { HEADER_SETTLE_MS } from '../../../chrome/use-settled-header-value';
import {
  closeHomeBoardSwitcher,
  getHomeBoardSwitcher,
  openHomeBoardSwitcher,
  resetHomeBoardSwitcher,
  settleHomeBoardSwitcher,
} from '../../board-switcher/home-board-switcher-store';
import { HomeBoardPill } from '../HomeBoardPill';

const pill = () => screen.getByRole('button');
const show = () => render(createElement(HomeBoardPill));

beforeEach(() => {
  phone.homeBoard = KILTER;
  phone.activeBoard = KILTER;
  phone.myBoards = [];
  phone.isResolving = false;
  phone.isBoardError = false;
  phone.isFocused = true;
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  resetHomeBoardSwitcher();
  vi.clearAllMocks();
});

it('opens the board sheet on the board it shows', () => {
  show();
  expect(pill().textContent).toBe('{"name":"Kilter 12×12","place":"Blochaus","angle":"40°"}');
  expect(pill().dataset.drawn).toBe('true');
  fireEvent.click(pill());
  expect(getHomeBoardSwitcher()).toEqual({ phase: 'open', anchor: KILTER, question: null });
  expect(pill().getAttribute('aria-expanded')).toBe('true');
  expect(taps.push).not.toHaveBeenCalled();
  expect(taps.haptic).toHaveBeenCalledOnce();
  expect(taps.track.mock.calls).toEqual([['Home Board Pill Tapped', { action: 'switch', board_name: 'kilter' }]]);
});

it('opens it on a board Home worked out by itself too', () => {
  phone.activeBoard = null;
  show();
  fireEvent.click(pill());
  expect(getHomeBoardSwitcher()).toEqual({ phase: 'open', anchor: KILTER, question: null });
  expect(taps.push).not.toHaveBeenCalled();
});

it('goes on to Climbs after the very first pick', () => {
  phone.homeBoard = null;
  phone.activeBoard = null;
  show();
  expect(pill().textContent).toBe('"noBoard"');
  fireEvent.click(pill());
  expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
  expect(taps.track.mock.calls).toEqual([['Home Board Pill Tapped', { action: 'find', board_name: null }]]);
});

it('reads the stored board again, and never names one Home worked out, when it could not be read', () => {
  phone.isBoardError = true;
  show();
  expect(pill().textContent).toBe('"failed"');
  expect(pill().dataset.drawn).toBe('false');
  fireEvent.click(pill());
  expect(taps.refetch).toHaveBeenCalledOnce();
  expect(taps.push).not.toHaveBeenCalled();
  expect(taps.track.mock.calls).toEqual([['Home Board Pill Tapped', { action: 'retry', board_name: null }]]);
});

it('does nothing and counts nothing while the board is worked out', () => {
  phone.homeBoard = null;
  phone.activeBoard = null;
  phone.isResolving = true;
  show();
  expect(pill().textContent).toBe('"loading"');
  fireEvent.click(pill());
  expect(taps.push).not.toHaveBeenCalled();
  expect(taps.track).not.toHaveBeenCalled();
});

describe('a pick while the board list slides away', () => {
  const PICKED = { ...KILTER, uuid: 'board-2', name: 'The steep one' };
  const change = (next: Partial<typeof phone>) =>
    act(() => {
      Object.assign(phone, next);
      phone.redraw();
    });
  const showIn = (isNativeHeader: boolean) => {
    vi.useFakeTimers();
    const provider = NativeHeaderActionContext.Provider;
    render(createElement(provider, { value: isNativeHeader }, createElement(HomeBoardPill)));
    change({ isFocused: false });
    change({ homeBoard: PICKED, activeBoard: PICKED });
  };

  it('waits in UIKit’s bar until the list is gone, as a title that changes under it can wedge the bar', () => {
    showIn(true);
    expect(pill().textContent).toContain('Kilter 12×12');
    change({ isFocused: true });
    act(() => void vi.advanceTimersByTime(HEADER_SETTLE_MS - 1));
    expect(pill().textContent).toContain('Kilter 12×12');
    act(() => void vi.advanceTimersByTime(1));
    expect(pill().textContent).toContain('The steep one');
  });

  it('waits for a board that turns up under the player too', () => {
    Object.assign(phone, { homeBoard: null, activeBoard: null, isResolving: true });
    showIn(true);
    change({ isResolving: false });
    expect(pill().textContent).toBe('"loading"');
  });

  it('names the board at once on a Home that loaded behind another tab', () => {
    Object.assign(phone, { homeBoard: null, activeBoard: null, isResolving: true, isFocused: false });
    showIn(true);
    change({ isResolving: false, isFocused: true });
    expect(pill().textContent).toContain('The steep one');
  });

  describe('in the sheet under the pill', () => {
    const pickIn = (isNativeHeader: boolean) => {
      render(
        createElement(NativeHeaderActionContext.Provider, { value: isNativeHeader }, createElement(HomeBoardPill)),
      );
      act(() => openHomeBoardSwitcher(KILTER as never));
      change({ homeBoard: PICKED, activeBoard: PICKED });
      act(() => closeHomeBoardSwitcher());
    };

    it('waits in UIKit’s bar until the sheet is gone. The caret turns back at once', () => {
      pickIn(true);
      expect(pill().textContent).toContain('Kilter 12×12');
      expect(pill().getAttribute('aria-expanded')).toBe('false');
      act(() => void settleHomeBoardSwitcher());
      expect(pill().textContent).toContain('The steep one');
    });

    it('shows at once in the other bars', () => {
      pickIn(false);
      expect(pill().textContent).toContain('The steep one');
    });

    it('waits too on a Home that had only just come up from behind another tab', () => {
      Object.assign(phone, { homeBoard: null, activeBoard: null, isResolving: true, isFocused: false });
      vi.useFakeTimers();
      render(createElement(NativeHeaderActionContext.Provider, { value: true }, createElement(HomeBoardPill)));
      change({ homeBoard: KILTER, activeBoard: KILTER, isResolving: false, isFocused: true });
      act(() => openHomeBoardSwitcher(KILTER as never));
      change({ homeBoard: PICKED, activeBoard: PICKED });
      act(() => closeHomeBoardSwitcher());
      expect(pill().textContent).toContain('Kilter 12×12');
      act(() => void settleHomeBoardSwitcher());
      expect(pill().textContent).toContain('The steep one');
    });
  });

  it('shows at once in the other bars', () => {
    showIn(false);
    expect(pill().textContent).toContain('The steep one');
  });
});
