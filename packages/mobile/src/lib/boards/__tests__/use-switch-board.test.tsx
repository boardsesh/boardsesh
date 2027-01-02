// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { UserBoard } from '@boardsesh/shared-schema';

const setActiveBoardMock = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const getActiveBoardWriteGenerationMock = vi.hoisted(() => vi.fn(() => 0));
const adoptFoundBoardMock = vi.hoisted(() => vi.fn());
const resolveBoardAngleMock = vi.hoisted(() => vi.fn());
const hapticMock = vi.hoisted(() => vi.fn());
const trackMock = vi.hoisted(() => vi.fn());
const reportErrorMock = vi.hoisted(() => vi.fn());
const showToastMock = vi.hoisted(() => vi.fn());

vi.mock('../../graphql/use-active-board', () => ({
  useSetActiveBoard: () => setActiveBoardMock,
  getActiveBoardWriteGeneration: getActiveBoardWriteGenerationMock,
}));
vi.mock('../../board-discovery/use-adopt-found-board', () => ({ useAdoptFoundBoard: () => adoptFoundBoardMock }));
vi.mock('../board-angle-store', () => ({ resolveBoardAngle: resolveBoardAngleMock }));
vi.mock('../../haptics', () => ({ hapticSelection: hapticMock }));
vi.mock('../../analytics', () => ({ track: trackMock }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: showToastMock }) }));
vi.mock('../../error-reporting', () => ({ reportError: reportErrorMock }));

import { useSwitchBoard, type SwitchBoardOptions } from '../use-switch-board';

const KILTER = {
  uuid: 'kilter-1',
  name: 'Pump Station - Kilter',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '1,20',
  angle: 40,
  gymUuid: 'gym-1',
} as unknown as UserBoard;

const TENSION = {
  uuid: 'tension-1',
  name: 'Pump Station - Tension',
  boardType: 'tension',
  layoutId: 8,
  sizeId: 3,
  setIds: '5,6',
  angle: 25,
  gymUuid: 'gym-1',
} as unknown as UserBoard;

// One of the climber's own boards, in no gym.
const HOME_HOMEWALL = {
  uuid: 'home-homewall',
  name: 'Garage wall',
  boardType: 'kilter',
  layoutId: 8,
  sizeId: 17,
  setIds: '26,27',
  angle: 30,
  gymUuid: null,
} as unknown as UserBoard;

function switcher(options: Partial<SwitchBoardOptions> = {}) {
  const { result } = renderHook(() => useSwitchBoard({ source: 'presence_sheet_sibling', ...options }));
  return result;
}

describe('useSwitchBoard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getActiveBoardWriteGenerationMock.mockReturnValue(0);
    setActiveBoardMock.mockResolvedValue(true);
    resolveBoardAngleMock.mockImplementation((board: UserBoard) => Promise.resolve(board.angle));
  });

  it('persists the target, then notifies, broadcasts and adopts', async () => {
    const onSwitched = vi.fn();
    const broadcastBoardPath = vi.fn();
    const result = switcher({ onSwitched, broadcastBoardPath });

    const outcome = await result.current(TENSION, KILTER);

    expect(outcome).toBe('switched');
    expect(setActiveBoardMock).toHaveBeenCalledWith({ ...TENSION, angle: 25 });
    expect(onSwitched).toHaveBeenCalledWith(TENSION);
    expect(broadcastBoardPath).toHaveBeenCalledWith({ ...TENSION, angle: 25 });
    expect(adoptFoundBoardMock).toHaveBeenCalledWith({ ...TENSION, angle: 25 });
  });

  // A "switch" to the wall you are already on must not report success, or the
  // prompt that sent the climber here clears as though something happened.
  it('is a no-op when the target is already the active board', async () => {
    const result = switcher();

    const outcome = await result.current(KILTER, KILTER);

    expect(outcome).toBe('noop');
    expect(setActiveBoardMock).not.toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
  });

  // The angle belongs to the wall being adopted. Carrying the current board's
  // angle across is how a climber ends up "on" a fixed wall at 40 degrees.
  it('adopts the target wall angle, never the angle of the board being left', async () => {
    resolveBoardAngleMock.mockResolvedValue(25);
    const result = switcher();

    await result.current(TENSION, KILTER);

    expect(resolveBoardAngleMock).toHaveBeenCalledWith(TENSION);
    expect(setActiveBoardMock).toHaveBeenCalledWith(expect.objectContaining({ angle: 25 }));
  });

  it('leaves the climber on the old board when the write fails', async () => {
    setActiveBoardMock.mockRejectedValue(new Error('storage full'));
    const onSwitched = vi.fn();
    const broadcastBoardPath = vi.fn();
    const result = switcher({ onSwitched, broadcastBoardPath });

    const outcome = await result.current(TENSION, KILTER);

    expect(outcome).toBe('failed');
    expect(onSwitched).not.toHaveBeenCalled();
    expect(broadcastBoardPath).not.toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(trackMock).toHaveBeenCalledWith('Board Swap Failed', expect.objectContaining({ reason: 'write_failed' }));
  });

  it.each(['rejected', 'superseded'])(
    'lets a sheet say that a %s write failed, in the place of a toast',
    async (how) => {
      if (how === 'rejected') {
        setActiveBoardMock.mockRejectedValue(new Error('storage full'));
      } else {
        setActiveBoardMock.mockResolvedValue(false);
      }
      const onFailed = vi.fn();
      const result = switcher({ source: 'home_switcher', onFailed });

      expect(await result.current(TENSION, KILTER)).toBe('failed');
      expect(onFailed.mock.calls).toEqual([[TENSION]]);
      expect(showToastMock).not.toHaveBeenCalled();
      expect(trackMock).toHaveBeenCalledWith('Board Swap Failed', expect.objectContaining({ source: 'home_switcher' }));
    },
  );

  // The write queue resolves false when a newer write took over before this one
  // committed, e.g. a crew roster's angle-follow landing mid-switch. The board
  // never changed, so nothing downstream may act as if it had: the connect that
  // follows the climb (#7001) would wait out its 15 s limit for a switch that
  // never happens, and the crew would be told about a board nobody is on.
  it('reports a superseded write as failed and leaves the climber where they were', async () => {
    setActiveBoardMock.mockResolvedValue(false);
    const onSwitched = vi.fn();
    const broadcastBoardPath = vi.fn();
    const result = switcher({ onSwitched, broadcastBoardPath });

    const outcome = await result.current(TENSION, KILTER);

    expect(outcome).toBe('failed');
    expect(onSwitched).not.toHaveBeenCalled();
    expect(broadcastBoardPath).not.toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalledWith('Board Swap Completed', expect.anything());
    expect(trackMock).toHaveBeenCalledWith('Board Swap Failed', expect.objectContaining({ reason: 'superseded' }));
    expect(showToastMock).toHaveBeenCalledWith('mobile.boardPresence.gymWalls.switchFailed', 'error');
  });

  it('keeps a newer board choice made while the target angle is resolving', async () => {
    let resolveAngle = (_angle: number) => {};
    resolveBoardAngleMock.mockReturnValueOnce(
      new Promise<number>((resolve) => {
        resolveAngle = resolve;
      }),
    );
    const onSwitched = vi.fn();
    const broadcastBoardPath = vi.fn();
    const result = switcher({ onSwitched, broadcastBoardPath });

    const olderSwitch = result.current(TENSION, KILTER);
    getActiveBoardWriteGenerationMock.mockReturnValue(1);
    resolveAngle(25);

    await expect(olderSwitch).resolves.toBe('failed');
    expect(setActiveBoardMock).not.toHaveBeenCalled();
    expect(onSwitched).not.toHaveBeenCalled();
    expect(broadcastBoardPath).not.toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
    expect(trackMock).not.toHaveBeenCalledWith('Board Swap Completed', expect.anything());
    expect(trackMock).toHaveBeenCalledWith('Board Swap Failed', expect.objectContaining({ reason: 'superseded' }));
  });

  it('skips adoption when the board list came from on-device data', async () => {
    const result = switcher({ isLocalOnly: true });

    await result.current(TENSION, KILTER);

    expect(setActiveBoardMock).toHaveBeenCalled();
    expect(adoptFoundBoardMock).not.toHaveBeenCalled();
  });

  it('reports the hop as same-gym and different-config', async () => {
    const result = switcher({ inSession: true, hasBleLink: true });

    await result.current(TENSION, KILTER);

    expect(trackMock).toHaveBeenCalledWith(
      'Board Swap Completed',
      expect.objectContaining({
        source: 'presence_sheet_sibling',
        toBoardUuid: 'tension-1',
        sameGym: true,
        sameConfig: false,
        inSession: true,
        hadBleLink: true,
      }),
    );
  });

  it('reports a hop between two identically configured walls as sameConfig', async () => {
    const twin = { ...KILTER, uuid: 'kilter-2', name: 'Pump Station - Kilter' } as unknown as UserBoard;
    const result = switcher();

    await result.current(twin, KILTER);

    expect(trackMock).toHaveBeenCalledWith('Board Swap Completed', expect.objectContaining({ sameConfig: true }));
  });

  it('switches with no previous board bound', async () => {
    const result = switcher();

    const outcome = await result.current(TENSION, null);

    expect(outcome).toBe('switched');
    expect(trackMock).toHaveBeenCalledWith('Board Swap Completed', expect.objectContaining({ sameGym: false }));
  });

  // One hook instance serves the sheet's rows and the play drawer's callout, so
  // the surface has to be named at the call or the two are indistinguishable in
  // the event log.
  it('reports the surface the hop was made from', async () => {
    const result = switcher();

    await result.current(TENSION, KILTER, 'move_to_wall_callout');

    expect(trackMock).toHaveBeenCalledWith(
      'Board Swap Completed',
      expect.objectContaining({ source: 'move_to_wall_callout' }),
    );
  });

  // #8510: the player's Switch board to one of the climber's own boards takes
  // this same switch, and reports itself apart from the gym callout.
  it("reports the player's switch to an owned board as switch_board_button", async () => {
    const result = switcher();

    await result.current(HOME_HOMEWALL, KILTER, 'switch_board_button');

    expect(trackMock).toHaveBeenCalledWith(
      'Board Swap Completed',
      expect.objectContaining({ source: 'switch_board_button', sameGym: false }),
    );
  });

  // Both events say where the climber came from, not only where they went.
  it('names the board being left on a completed swap', async () => {
    const result = switcher();

    await result.current(TENSION, KILTER, 'move_to_wall_callout');

    expect(trackMock).toHaveBeenCalledWith(
      'Board Swap Completed',
      expect.objectContaining({ fromBoardUuid: 'kilter-1', toBoardUuid: 'tension-1' }),
    );
  });

  it('names the board being left on a failed swap', async () => {
    setActiveBoardMock.mockRejectedValue(new Error('storage full'));
    const result = switcher();

    await result.current(HOME_HOMEWALL, KILTER, 'switch_board_button');

    expect(trackMock).toHaveBeenCalledWith('Board Swap Failed', {
      source: 'switch_board_button',
      fromBoardUuid: 'kilter-1',
      toBoardUuid: 'home-homewall',
      reason: 'write_failed',
    });
  });

  it('names no board being left when none was bound', async () => {
    const result = switcher();

    await result.current(TENSION, null);

    const completed = trackMock.mock.calls.find(([event]) => event === 'Board Swap Completed');
    expect(completed?.[1]).toMatchObject({ fromBoardUuid: undefined, toBoardUuid: 'tension-1' });
  });

  // A board in another building never becomes the crew's: renaming the
  // session's board path would point every later joiner at the climber's
  // garage. The switch itself still lands, and is still reported.
  it('tells the crew nothing about a move to a board in another building', async () => {
    const onSwitched = vi.fn();
    const broadcastBoardPath = vi.fn();
    const result = switcher({ onSwitched, broadcastBoardPath, inSession: true });

    const outcome = await result.current(HOME_HOMEWALL, KILTER, 'switch_board_button');

    expect(outcome).toBe('switched');
    expect(setActiveBoardMock).toHaveBeenCalledWith({ ...HOME_HOMEWALL, angle: 30 });
    expect(onSwitched).toHaveBeenCalledWith(HOME_HOMEWALL);
    expect(broadcastBoardPath).not.toHaveBeenCalled();
    expect(trackMock).toHaveBeenCalledWith('Board Swap Completed', expect.objectContaining({ inSession: true }));
  });

  // Two boards in no gym are not one room: a gym uuid both lack proves nothing.
  it('tells the crew nothing about a move between two boards in no gym', async () => {
    const broadcastBoardPath = vi.fn();
    const result = switcher({ broadcastBoardPath, inSession: true });
    const shedBoard = { ...HOME_HOMEWALL, uuid: 'shed-board', name: 'Shed wall' } as unknown as UserBoard;

    const outcome = await result.current(HOME_HOMEWALL, shedBoard, 'switch_board_button');

    expect(outcome).toBe('switched');
    expect(broadcastBoardPath).not.toHaveBeenCalled();
  });

  // The owned branch can win for a board at this gym while the gym roster is
  // still loading. Where the switch came from doesn't matter: a board in the
  // crew's room is the crew's.
  it('tells the crew about an owned board at the same gym', async () => {
    const broadcastBoardPath = vi.fn();
    const result = switcher({ broadcastBoardPath, inSession: true });
    const ownedAtGym = { ...TENSION, uuid: 'owned-tension', isOwned: true } as unknown as UserBoard;

    await result.current(ownedAtGym, KILTER, 'switch_board_button');

    expect(broadcastBoardPath).toHaveBeenCalledWith({ ...ownedAtGym, angle: 25 });
  });

  it('tells the crew nothing when no board was bound before the switch', async () => {
    const broadcastBoardPath = vi.fn();
    const result = switcher({ broadcastBoardPath, inSession: true });

    await result.current(TENSION, null);

    expect(broadcastBoardPath).not.toHaveBeenCalled();
  });

  it('falls back to the hook default when no surface is named', async () => {
    const result = switcher();

    await result.current(TENSION, KILTER);

    expect(trackMock).toHaveBeenCalledWith(
      'Board Swap Completed',
      expect.objectContaining({ source: 'presence_sheet_sibling' }),
    );
  });
});
