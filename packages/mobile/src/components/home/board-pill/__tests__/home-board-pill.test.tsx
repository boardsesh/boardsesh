// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
}));
const taps = vi.hoisted(() => ({ push: vi.fn(), track: vi.fn(), refetch: vi.fn(), haptic: vi.fn() }));

vi.mock('expo-router', () => ({ useRouter: () => ({ push: taps.push, navigate: vi.fn() }) }));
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
  HomeBoardPillView: ({ state, board, onPress }: HomeBoardPillViewProps) =>
    createElement(
      'button',
      { onClick: onPress, 'data-drawn': String(!!board) },
      JSON.stringify(state.kind === 'board' ? state.summary : state.kind),
    ),
}));

import { HomeBoardPill } from '../HomeBoardPill';

const pill = () => screen.getByRole('button');
const show = () => render(createElement(HomeBoardPill));

beforeEach(() => {
  phone.homeBoard = KILTER;
  phone.activeBoard = KILTER;
  phone.myBoards = [];
  phone.isResolving = false;
  phone.isBoardError = false;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('opens the boards, and a new pick comes back to Home', () => {
  show();
  expect(pill().textContent).toBe('{"name":"Kilter 12×12","place":"Blochaus","angle":"40°"}');
  expect(pill().dataset.drawn).toBe('true');
  fireEvent.click(pill());
  expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]]);
  expect(taps.haptic).toHaveBeenCalledOnce();
  expect(taps.track.mock.calls).toEqual([['Home Board Pill Tapped', { action: 'switch', board_name: 'kilter' }]]);
});

it('comes back to Home from a board Home worked out by itself too', () => {
  phone.activeBoard = null;
  show();
  fireEvent.click(pill());
  expect(taps.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/home' } }]]);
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
