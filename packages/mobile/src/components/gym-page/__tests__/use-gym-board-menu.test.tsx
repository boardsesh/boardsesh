// @vitest-environment jsdom
// A board picked on the gym page: in the picker that Home's pill opened it is a move between two boards of one gym,
// everywhere else the plain bind.
import { createElement, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ActivateBoardOptions } from '../../../lib/boards/use-activate-board';
import type { DiscoveryBoardItem } from '../../board-discovery/BoardDiscoveryCardView';

const phone = vi.hoisted(() => ({ activeBoard: null as unknown, params: {} as Record<string, string> }));
const did = vi.hoisted(() => ({ bind: vi.fn(), clearBoardOverride: vi.fn(), tellCrew: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, AccessibilityInfo: {} }));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useLocalSearchParams: () => phone.params }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('../../../lib/graphql/hooks', () => {
  const mutation = () => ({ mutateAsync: vi.fn() });
  return {
    useDeleteBoard: mutation,
    useDetachBoardFromGym: mutation,
    useLinkBoardToGym: mutation,
    useUnfollowBoard: mutation,
  };
});
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: phone.activeBoard }),
  getActiveBoardWriteGeneration: () => 0,
  useClearActiveBoardIfCurrentGeneration: () => vi.fn(),
  useSetActiveBoardIfCurrentGeneration: () => vi.fn(),
}));
vi.mock('../../../lib/boards/board-angle-store', () => ({ resolveBoardAngle: async () => 25 }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useDirectoryReportsEnabled: () => false }));
vi.mock('../../../providers/queue-provider', () => ({
  useQueueActions: () => ({ clearSession: vi.fn() }),
  useQueueSessionControls: () => ({ sessionId: 'session-1' }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ clearBoardOverride: did.clearBoardOverride }),
}));
vi.mock('../../../providers/use-session-board-broadcast', () => ({ useSessionBoardBroadcast: () => did.tellCrew }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../settings', () => ({ forgetOfflineBoard: vi.fn() }));
vi.mock('../use-gym-board-reports', () => ({ useGymBoardReports: () => ({ sheets: null }) }));
vi.mock('../../../lib/boards/use-activate-board', () => ({
  useActivateBoard:
    ({ onBound, offersDownload }: ActivateBoardOptions) =>
    async (board: UserBoard) => {
      did.bind(board, offersDownload);
      await onBound?.(board, { pickSource: undefined, followed: false });
      return true;
    },
}));

import { HomePickerContext } from '../../../lib/boards/home-picker-context';
import { useHomePicker } from '../../../lib/boards/use-home-picker';
import { useGymBoardMenu } from '../use-gym-board-menu';

const board = (uuid: string) => ({ uuid, name: uuid, gymUuid: 'crux', angle: 40 }) as UserBoard;
const KILTER = board('kilter');
const MOON = board('moon');

/** The gym page, pushed over a picker whose list was opened with these params. Null: outside the picker. */
async function pickOnGymPage(listParams: Record<string, string> | null) {
  const openedFromHome = listParams ? { current: false } : null;
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(HomePickerContext.Provider, { value: openedFromHome }, children);
  if (listParams) {
    phone.params = listParams;
    renderHook(() => useHomePicker(), { wrapper });
  }
  phone.params = { gym: 'crux', returnTo: '/(tabs)/home' };
  const page = { gymUuid: 'crux', gymName: 'Crux', boards: [KILTER, MOON], viewerId: 'me', canManage: true };
  const { result } = renderHook(() => useGymBoardMenu({ ...page, returnTo: '/(tabs)/home' }), { wrapper });
  await act(async () => result.current.onPressBoard({ key: 'moon' } as DiscoveryBoardItem));
}

beforeEach(() => {
  phone.activeBoard = KILTER;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('moves to the board at its last angle, tells the crew and asks nothing, in the picker Home opened', async () => {
  await pickOnGymPage({ rowGym: 'crux', rowBoards: 'kilter' });
  expect(did.bind.mock.calls).toEqual([[{ ...MOON, angle: 25 }, false]]);
  expect(did.tellCrew.mock.calls).toEqual([[{ ...MOON, angle: 25 }]]);
  expect(did.clearBoardOverride).toHaveBeenCalledOnce();
});

it.each([
  ['in a picker that Climbs opened', { returnTo: '/(tabs)/climbs' }],
  ['outside the picker', null],
])('is the plain bind %s', async (_where, listParams) => {
  await pickOnGymPage(listParams);
  expect(did.bind.mock.calls).toEqual([[MOON, true]]);
  expect(did.tellCrew).not.toHaveBeenCalled();
  expect(did.clearBoardOverride).not.toHaveBeenCalled();
});
