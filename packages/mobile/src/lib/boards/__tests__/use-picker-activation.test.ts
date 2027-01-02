// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ActivateBoardOptions } from '../use-activate-board';

const phone = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  sessionId: null as string | null,
  generation: 0,
  isBindRefused: false,
}));
const did = vi.hoisted(() => ({
  bind: vi.fn(),
  askedToOffer: vi.fn(),
  clearBoardOverride: vi.fn(),
  tellCrew: vi.fn(),
  showToast: vi.fn(),
  announce: vi.fn(),
  resolveBoardAngle: vi.fn(async () => 25),
}));
vi.mock('expo-router', () => ({ useLocalSearchParams: () => phone.params }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, { board = '' } = {}) => `${key} ${board}`.trim() }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ clearBoardOverride: did.clearBoardOverride }),
}));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueSessionControls: () => ({ sessionId: phone.sessionId }),
}));
vi.mock('../../../providers/use-session-board-broadcast', () => ({ useSessionBoardBroadcast: () => did.tellCrew }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: did.showToast }) }));
vi.mock('../../announce-queued', () => ({ announceQueued: did.announce }));
vi.mock('../../error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../graphql/use-active-board', () => ({ getActiveBoardWriteGeneration: () => phone.generation }));
vi.mock('../board-angle-store', () => ({ resolveBoardAngle: did.resolveBoardAngle }));
vi.mock('../use-activate-board', () => ({
  useActivateBoard:
    ({ onBound, offersDownload }: ActivateBoardOptions) =>
    async (board: UserBoard, pick?: { pickSource?: 'gym_walls' }) => {
      did.askedToOffer(offersDownload);
      did.bind(board, pick);
      if (!phone.isBindRefused) {
        await onBound?.(board, { pickSource: pick?.pickSource, followed: false });
      }
      return !phone.isBindRefused;
    },
}));

import { usePickerActivation } from '../use-picker-activation';

const board = (uuid: string, more: Partial<UserBoard> = {}) =>
  ({ uuid, name: uuid, gymUuid: 'crux', angle: 40, ...more }) as UserBoard;
const KILTER = board('kilter', { angle: 30 });
const MOON = board('moon');
const PICK = { pickSource: 'gym_walls' } as const;
const onBound = vi.fn(async () => {});
const open = (more: Partial<Parameters<typeof usePickerActivation>[0]> = {}) =>
  renderHook(() =>
    usePickerActivation({
      returnTo: '/(tabs)/home',
      activeBoard: KILTER,
      knownBoards: [KILTER, MOON],
      onBound,
      ...more,
    }),
  ).result.current;

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, {
    params: { rowGym: 'crux', rowBoards: 'kilter' },
    sessionId: null,
    generation: 0,
    isBindRefused: false,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('brings a board back at its last angle on this phone', async () => {
  await open()(MOON, PICK);
  expect(did.bind.mock.calls).toEqual([[{ ...MOON, angle: 25 }, PICK]]);
});

it('leaves the board they’re on at the angle it is at', async () => {
  await open()({ ...KILTER, angle: 40 }, PICK);
  expect(did.bind).toHaveBeenCalledWith({ ...KILTER, angle: 30 }, PICK);
  expect(did.tellCrew).not.toHaveBeenCalled();
});

it('picks the board at its listed angle when the last one can’t be read', async () => {
  did.resolveBoardAngle.mockRejectedValueOnce(new Error('locked'));
  await open()(MOON, PICK);
  expect(did.bind).toHaveBeenCalledWith(MOON, PICK);
});

it('tells the crew about a move inside the gym, with the angle it came back at', async () => {
  await open()(MOON, PICK);
  expect(did.tellCrew.mock.calls).toEqual([[{ ...MOON, angle: 25 }]]);
});

it('knows the gym when the stored copy of the board they’re on has lost it', async () => {
  await open({ activeBoard: { ...KILTER, gymUuid: null } })(MOON, PICK);
  expect(did.tellCrew).toHaveBeenCalledOnce();
});

it.each([
  ['a board at another gym', { gymUuid: 'far' }],
  ['a board at no gym', { gymUuid: null }],
])('says nothing to the crew about %s', async (_what, place) => {
  await open({ knownBoards: [] })(board('away', place), PICK);
  expect(did.bind).toHaveBeenCalledOnce();
  expect(did.tellCrew).not.toHaveBeenCalled();
});

it('lets go of a board that a climb was opened on, and still reports the pick', async () => {
  await open()(MOON, PICK);
  expect(did.clearBoardOverride).toHaveBeenCalledOnce();
  expect(onBound).toHaveBeenCalledWith({ ...MOON, angle: 25 }, expect.objectContaining(PICK));
});

it('tells a screen reader once the picker is out of the way', async () => {
  await open()(MOON, PICK);
  expect(did.announce).not.toHaveBeenCalled();
  act(() => void vi.runAllTimers());
  expect(did.announce.mock.calls).toEqual([['mobile.gymPicks.switchedTo moon']]);
});

it('does none of it for a bind that was refused', async () => {
  phone.isBindRefused = true;
  expect(await open()(MOON, PICK)).toBe(false);
  act(() => void vi.runAllTimers());
  expect(did.clearBoardOverride).not.toHaveBeenCalled();
  expect(did.tellCrew).not.toHaveBeenCalled();
  expect(did.announce).not.toHaveBeenCalled();
});

it('binds the first of two quick taps', async () => {
  const activate = open();
  expect(await Promise.all([activate(MOON, PICK), activate(board('tension'), PICK)])).toEqual([true, false]);
  expect(did.bind.mock.calls.map(([{ uuid }]) => uuid)).toEqual(['moon']);
});

it.each([
  ['asks about a download outside a session', 'crux', null, true],
  ['asks nothing during a session', 'crux', 'session-1', false],
  ['asks in a session as before when something else opened the picker', '', 'session-1', true],
])('%s', async (_what, rowGym, sessionId, offers) => {
  Object.assign(phone, { params: { rowGym }, sessionId });
  await open()(MOON, PICK);
  expect(did.askedToOffer.mock.calls).toEqual([[offers]]);
});

it('gives way to a board that was chosen while the angle was read', async () => {
  did.resolveBoardAngle.mockImplementationOnce(async () => {
    phone.generation += 1;
    return 25;
  });
  await open()(MOON, PICK);
  expect(did.bind).not.toHaveBeenCalled();
  expect(did.showToast).toHaveBeenCalledWith('mobile.boardSwitchError', 'error');
});

it('binds as it always did when the picker was opened from anywhere else', async () => {
  phone.params = { returnTo: '/(tabs)/climbs' };
  expect(await open()(MOON, PICK)).toBe(true);
  act(() => void vi.runAllTimers());
  expect(did.bind.mock.calls).toEqual([[MOON, PICK]]);
  expect(onBound).toHaveBeenCalledOnce();
  expect(did.clearBoardOverride).not.toHaveBeenCalled();
  expect(did.tellCrew).not.toHaveBeenCalled();
  expect(did.announce).not.toHaveBeenCalled();
});

it('says so when the bind was refused in a picker opened from anywhere else', async () => {
  Object.assign(phone, { params: {}, isBindRefused: true });
  expect(await open()(MOON, PICK)).toBe(false);
});
