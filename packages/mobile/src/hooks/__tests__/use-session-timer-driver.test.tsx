// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  BoardPresenceProvider,
  type BoardPresenceClient,
  useBoardPresenceCurrent,
} from '@boardsesh/board-presence-react';
import type { BoardConnectionHolder, BoardPresenceEvent } from '@boardsesh/shared-schema';
import { notifyWsConnectionEnded } from '../../lib/graphql/ws-client-lifecycle';
import { useSessionTimerDriver } from '../use-session-timer-driver';
import { useConfirmedWallDeviceHold } from '../use-confirmed-wall-device-hold';
import { setSetting } from '../../settings';

const inputs = vi.hoisted(() => ({
  isCrewSession: false,
  boardUuid: 'board-a',
  timerName: 'Rogue' as string | null,
  offline: false,
  backgrounded: false,
  connection: {
    inAppBoardConnection: 'disconnected' as string,
    localConnected: false,
    holderDisplayName: null as string | null,
    bluetooth: { wallDevice: false, reportedVirtualBoardUuid: null as string | null },
    wallHeldLocally: false,
    wallHeldByOtherUser: false,
  },
}));

vi.mock('../../providers/queue-provider', () => ({ useIsCrewSession: () => inputs.isCrewSession }));
vi.mock('../../components/ble/use-board-connection-state', () => ({
  useBoardConnectionState: () => inputs.connection,
}));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: vi.fn() }));
vi.mock('../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => inputs.backgrounded }));
vi.mock('../../lib/connectivity/use-connectivity', () => ({
  selectEffectiveOffline: vi.fn(),
  useConnectivityField: () => inputs.offline,
}));
vi.mock('../../providers/board-presence-provider', () => ({
  useBoardPresenceControls: () => ({ boardId: 1, boardUuid: inputs.boardUuid }),
}));
vi.mock('../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: { uuid: 'board-a', timerName: inputs.timerName },
    isBoardSelectionCurrent: () => true,
  }),
}));
vi.mock('../use-viewer-user-id', () => ({ useViewerUserId: () => 'me' }));
vi.mock('../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));

beforeEach(() => {
  inputs.isCrewSession = false;
  inputs.boardUuid = 'board-a';
  inputs.offline = false;
  inputs.backgrounded = false;
  inputs.timerName = 'Rogue';
  inputs.connection = {
    inAppBoardConnection: 'disconnected',
    localConnected: false,
    holderDisplayName: null,
    bluetooth: { wallDevice: false, reportedVirtualBoardUuid: null },
    wallHeldLocally: false,
    wallHeldByOtherUser: false,
  };
});

afterEach(() => {
  vi.useRealTimers();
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
    inputs.connection = {
      ...inputs.connection,
      inAppBoardConnection: 'connectedByMe',
      localConnected: true,
      holderDisplayName: null,
    };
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

const me = { userId: 'me', displayName: 'Climber' };
const peer = { userId: 'peer', displayName: 'Other climber' };

function renderWall(initial: BoardConnectionHolder | null = me, reported: string | null = 'board-a') {
  inputs.connection = {
    ...inputs.connection,
    inAppBoardConnection: 'connectedByMe',
    bluetooth: { wallDevice: true, reportedVirtualBoardUuid: reported },
    wallHeldLocally: true,
  };
  const events = new Set<(event: BoardPresenceEvent) => void>();
  const reconnects = new Set<() => void>();
  const failStreams = new Set<(error: unknown) => void>();
  const fetchConnection = vi.fn<NonNullable<BoardPresenceClient['fetchConnection']>>(async () => initial);
  const fetchWallTimerName = vi.fn<NonNullable<BoardPresenceClient['fetchWallTimerName']>>(async () => null);
  const client: BoardPresenceClient = {
    fetchWallTimerName,
    subscribeNowPlaying: (_id, onEvent, onError) => {
      events.add(onEvent);
      if (onError) {
        failStreams.add(onError);
      }
      return () => {
        events.delete(onEvent);
        if (onError) {
          failStreams.delete(onError);
        }
      };
    },
    onReconnect: (listener) => {
      reconnects.add(listener);
      return () => reconnects.delete(listener);
    },
    fetchConnection,
    fetchRecentClimbs: async () => [],
    fetchStats: async () => ({ climbsSentCount: 0, distinctClimbersCount: 0 }),
    reportClimb: vi.fn(),
    resolveBoardForSerial: vi.fn(),
  };
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <BoardPresenceProvider boardId={1} boardUuid="board-a" client={client}>
        {children}
      </BoardPresenceProvider>
    );
  }
  const hook = renderHook(
    () => {
      const { isLive, holder } = useBoardPresenceCurrent();
      const wallHold = useConfirmedWallDeviceHold();
      const { canDriveGymTimer } = useSessionTimerDriver(wallHold !== null);
      return { isLive, visibleHolder: holder?.userId, canDriveGymTimer, timerName: wallHold?.timerName };
    },
    { wrapper },
  );
  return {
    ...hook,
    fetchWallTimerName,
    fetchConnection,
    publish: (holder: BoardConnectionHolder | null, seq: number) =>
      act(() => {
        for (const listener of events) {
          listener({ __typename: 'BoardConnectionChanged', holder, seq });
        }
      }),
    reconnect: () =>
      act(() => {
        for (const listener of reconnects) {
          listener();
        }
      }),
    fail: () =>
      act(() => {
        for (const listener of failStreams) {
          listener(new Error('Connection lost'));
        }
      }),
  };
}

describe('wall device ownership', () => {
  it('waits for the local report on each take even when the previous holder is still visible', async () => {
    const { result, rerender, fetchConnection } = renderWall(me, null);
    await act(async () => {});
    expect(result.current.visibleHolder).toBe('me');
    expect(result.current.canDriveGymTimer).toBe(false);
    expect(fetchConnection).toHaveBeenCalledTimes(1);

    inputs.connection.bluetooth.reportedVirtualBoardUuid = 'board-a';
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    inputs.connection.wallHeldLocally = false;
    rerender();
    inputs.connection.wallHeldLocally = true;
    inputs.connection.bluetooth.reportedVirtualBoardUuid = null;
    rerender();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
    expect(fetchConnection).toHaveBeenCalledTimes(2);
  });

  it('revokes the timer immediately for a peer or a different board', async () => {
    inputs.isCrewSession = true;
    const { result, rerender, publish, fetchConnection } = renderWall(null);
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
    fetchConnection.mockResolvedValue(me);
    publish(me, 1);
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    publish(peer, 2);
    expect(result.current.canDriveGymTimer).toBe(false);
    publish(me, 3);
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    inputs.boardUuid = 'board-b';
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
  });

  it('keeps the timer off while a restarted feed shows the cached holder', async () => {
    vi.useFakeTimers();
    const { result, fail, fetchConnection } = renderWall();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    let resolveRead: (holder: BoardConnectionHolder) => void = () => {};
    const delayed = new Promise<BoardConnectionHolder>((resolve) => {
      resolveRead = resolve;
    });
    fetchConnection.mockReturnValue(delayed);
    fail();
    expect(result.current.canDriveGymTimer).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(result.current).toMatchObject({ isLive: true, visibleHolder: 'me', canDriveGymTimer: false });
    await act(async () => resolveRead(peer));
    expect(result.current.canDriveGymTimer).toBe(false);
  });

  it('invalidates an apparently live hold on socket loss and waits for a new read', async () => {
    const { result, reconnect, fetchConnection } = renderWall();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    act(notifyWsConnectionEnded);
    expect(result.current.canDriveGymTimer).toBe(false);
    fetchConnection.mockRejectedValue(new Error('unavailable'));
    reconnect();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
    fetchConnection.mockResolvedValue(me);
    reconnect();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
  });

  it.each(['offline', 'backgrounded'] as const)('rechecks after being %s', async (reason) => {
    const { result, rerender, fetchConnection } = renderWall();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    inputs[reason] = true;
    rerender();
    expect(result.current.canDriveGymTimer).toBe(false);
    inputs[reason] = false;
    fetchConnection.mockResolvedValue(peer);
    rerender();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
  });

  it('refuses a temporary name if a fresh read still shows another holder', async () => {
    inputs.timerName = null;
    const { result, fetchWallTimerName, publish } = renderWall(peer);
    fetchWallTimerName.mockResolvedValue('  Rogue Echo  ');
    await act(async () => {});
    expect(fetchWallTimerName).not.toHaveBeenCalled();
    expect(result.current.canDriveGymTimer).toBe(false);
    publish(me, 1);
    await act(async () => {});
    expect(fetchWallTimerName).toHaveBeenCalledWith(1, 'board-a');
    expect(result.current.canDriveGymTimer).toBe(false);
    expect(inputs.timerName).toBeNull();
  });

  it('uses the temporary timer only after both holder checks and relinquishes it to a peer', async () => {
    inputs.timerName = null;
    const { result, fetchConnection, fetchWallTimerName, publish } = renderWall(peer);
    fetchWallTimerName.mockResolvedValue('  Rogue Echo  ');
    await act(async () => {});
    fetchConnection.mockResolvedValue(me);
    publish(me, 1);
    expect(result.current.canDriveGymTimer).toBe(false);
    await act(async () => {});
    expect(result.current).toMatchObject({ canDriveGymTimer: true, timerName: 'Rogue Echo' });
    publish(peer, 2);
    expect(result.current).toMatchObject({ canDriveGymTimer: false, timerName: undefined });
    expect(inputs.timerName).toBeNull();
  });

  it('discards a late name across release and retake', async () => {
    inputs.timerName = null;
    const { result, rerender, fetchWallTimerName } = renderWall();
    let finish: (name: string) => void = () => {};
    fetchWallTimerName.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await act(async () => {});
    expect(fetchWallTimerName).toHaveBeenCalledTimes(1);
    inputs.connection.wallHeldLocally = false;
    rerender();
    inputs.connection.wallHeldLocally = true;
    fetchWallTimerName.mockResolvedValue('Replacement');
    rerender();
    await act(async () => {});
    expect(result.current.timerName).toBe('Replacement');
    await act(async () => finish('Old'));
    expect(result.current.timerName).toBe('Replacement');
  });

  it('discards the pairing on socket loss and fails closed on a denied or unavailable lookup', async () => {
    inputs.timerName = null;
    const { result, reconnect, fetchWallTimerName } = renderWall();
    fetchWallTimerName.mockResolvedValueOnce('First');
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(true);
    act(notifyWsConnectionEnded);
    expect(result.current.timerName).toBeUndefined();
    fetchWallTimerName.mockRejectedValueOnce(new Error('NOT_FOUND'));
    reconnect();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
    fetchWallTimerName.mockResolvedValue('Second');
    reconnect();
    await act(async () => {});
    expect(result.current).toMatchObject({ canDriveGymTimer: true, timerName: 'Second' });
  });

  it('never drives the timer for personal rests in a crew on a virtual take', async () => {
    inputs.timerName = null;
    inputs.isCrewSession = true;
    setSetting('restTimerPersonal', true);
    try {
      const { result, fetchWallTimerName } = renderWall();
      fetchWallTimerName.mockResolvedValue('Guest timer');
      await act(async () => {});
      expect(result.current.canDriveGymTimer).toBe(false);
    } finally {
      act(() => {
        setSetting('restTimerPersonal', false);
      });
    }
  });

  it('does not open a second subscription without a paired timer', async () => {
    inputs.timerName = ' ';
    const { result, fetchConnection } = renderWall();
    await act(async () => {});
    expect(result.current.canDriveGymTimer).toBe(false);
    expect(fetchConnection).toHaveBeenCalledTimes(1);
  });
});
