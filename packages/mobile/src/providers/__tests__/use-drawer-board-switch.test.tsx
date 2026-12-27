// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ done: [] as unknown[][] }));
vi.mock('expo-router', () => ({
  router: {
    dismiss: (count: number) => phone.done.push(['dismiss', count]),
    push: ({ pathname }: { pathname: string }) => phone.done.push(['push', pathname]),
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../dialog-provider', () => ({ useConfirm: () => async () => true }));
// The climb's board is nowhere near: only the picker can switch to it.
vi.mock('../../lib/boards/switch-board-target', () => ({ resolveSwitchBoardTarget: () => ({ via: 'picker' }) }));

import { registerPlayerRoute } from '../../lib/climb-videos/drawer-over-video';
import type { useSwitchBoard } from '../../lib/boards/use-switch-board';
import { useDrawerBoardSwitch } from '../use-drawer-board-switch';

const switchToPicker = () => {
  const { result } = renderHook(() =>
    useDrawerBoardSwitch({
      shared: null,
      switchBoard: (async () => 'noop') as unknown as ReturnType<typeof useSwitchBoard>,
      climbBoard: null,
      activeBoard: null,
      gymBoards: [],
      ownedBoards: [],
      isBoardVisible: () => true,
    }),
  );
  void result.current.handleSwitchBoardFromDrawer();
  return phone.done;
};

let stopRoute = () => {};
beforeEach(() => {
  phone.done = [];
});
afterEach(() => stopRoute());

describe('Switch to the board, by way of the picker', () => {
  it('closes the drawer first', () => {
    expect(switchToPicker()).toEqual([
      ['dismiss', 1],
      ['push', '/boards'],
    ]);
  });

  it('takes the videos that the drawer lies on along, so the picker closes onto the app', () => {
    const nothing = () => {};
    stopRoute = registerPlayerRoute({
      videosUnder: () => 2,
      videoUnder: () => null,
      close: nothing,
      closeOverVideo: nothing,
      leave: nothing,
    });
    expect(switchToPicker()).toEqual([
      ['dismiss', 3],
      ['push', '/boards'],
    ]);
  });
});
