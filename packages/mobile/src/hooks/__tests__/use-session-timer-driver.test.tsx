// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { setSetting } from '../../settings';
import { renderHook } from '@testing-library/react';

const inputs = vi.hoisted(() => ({
  isCrewSession: false,
  holderUserId: 'me' as string | null,
  boardUuid: 'board-a',
  presenceLive: true,
  connection: {
    inAppBoardConnection: 'disconnected' as string,
    localConnected: false,
    holderDisplayName: null as string | null,
    bluetooth: { wallDevice: false },
    wallHeldLocally: false,
    wallHeldByOtherUser: false,
  },
}));

vi.mock('../../providers/queue-provider', () => ({ useIsCrewSession: () => inputs.isCrewSession }));
vi.mock('../../components/ble/use-board-connection-state', () => ({
  useBoardConnectionState: () => inputs.connection,
}));

vi.mock('@boardsesh/board-presence-react', async () => {
  const { createContext } = await import('react');
  return {
    BoardPresenceCurrentContext: createContext({
      get isLive() {
        return inputs.presenceLive;
      },
      get holder() {
        return { userId: inputs.holderUserId };
      },
    }),
  };
});
vi.mock('../../providers/board-presence-provider', () => ({
  useBoardPresenceControls: () => ({ boardId: 1, boardUuid: inputs.boardUuid }),
}));
vi.mock('../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { uuid: 'board-a' }, isBoardSelectionCurrent: () => true }),
}));
vi.mock('../use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

import { useSessionTimerDriver } from '../use-session-timer-driver';
import { useConfirmedWallDeviceHold } from '../use-confirmed-wall-device-hold';

beforeEach(() => {
  inputs.isCrewSession = false;
  inputs.holderUserId = 'me';
  inputs.boardUuid = 'board-a';
  inputs.presenceLive = true;
  inputs.connection = {
    inAppBoardConnection: 'disconnected',
    localConnected: false,
    holderDisplayName: null,
    bluetooth: { wallDevice: false },
    wallHeldLocally: false,
    wallHeldByOtherUser: false,
  };
});

describe('useSessionTimerDriver', () => {
  it('feeds crew membership, wall ownership and the board link into the one rule', () => {
    inputs.isCrewSession = true;
    inputs.connection = {
      ...inputs.connection,
      inAppBoardConnection: 'heldByPeer',
      localConnected: true,
      holderDisplayName: 'Sam',
    };
    const { result } = renderHook(() => useSessionTimerDriver());

    expect(result.current).toEqual({
      role: 'passenger',
      canAdvanceQueue: false,
      canDriveGymTimer: true,
      blockedReason: 'crewPassenger',
      pacerDisplayName: 'Sam',
    });
  });

  it('never lets a personal rest move a shared wall or drive the gym timer, even for the holder', () => {
    inputs.isCrewSession = true;
    inputs.connection = { ...inputs.connection, inAppBoardConnection: 'connectedByMe', localConnected: true, holderDisplayName: null };
    setSetting('restTimerPersonal', true);
    const { result, unmount } = renderHook(() => useSessionTimerDriver());
    expect(result.current).toMatchObject({
      canAdvanceQueue: false,
      canDriveGymTimer: false,
      blockedReason: 'personal',
    });
    unmount();
    setSetting('restTimerPersonal', false);
  });

  it('hands back the same object while the answer is unchanged', () => {
    const { result, rerender } = renderHook(() => useSessionTimerDriver());
    const first = result.current;

    // A fresh connection object with the same values, as a BLE context update makes.
    inputs.connection = { ...inputs.connection };
    rerender();
    expect(result.current).toBe(first);

    inputs.isCrewSession = true;
    rerender();
    expect(result.current).not.toBe(first);
    expect(result.current.role).toBe('unheld');
  });
});

describe('wall device ownership', () => {
  it('revokes the timer when a peer takes the wall, even before the local hold clears', () => {
    inputs.isCrewSession = true;
    inputs.connection = {
      ...inputs.connection,
      inAppBoardConnection: 'connectedByMe',
      bluetooth: { wallDevice: true },
      wallHeldLocally: true,
    };
    const { result, rerender } = renderHook(() => useSessionTimerDriver(useConfirmedWallDeviceHold()));
    expect(result.current.canDriveGymTimer).toBe(true);
    inputs.holderUserId = 'peer';
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
  });

  it('waits for confirmation and refuses stale board bindings or a lost feed', () => {
    inputs.connection = {
      ...inputs.connection,
      inAppBoardConnection: 'connectedByMe',
      bluetooth: { wallDevice: true },
      wallHeldLocally: true,
    };
    inputs.holderUserId = null;
    const { result, rerender } = renderHook(() => useSessionTimerDriver(useConfirmedWallDeviceHold()));
    expect(result.current.canDriveGymTimer).toBe(false);
    inputs.holderUserId = 'me';
    rerender();
    expect(result.current.canDriveGymTimer).toBe(true);
    inputs.boardUuid = 'board-b';
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
    inputs.boardUuid = 'board-a';
    inputs.presenceLive = false;
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
  });
});
