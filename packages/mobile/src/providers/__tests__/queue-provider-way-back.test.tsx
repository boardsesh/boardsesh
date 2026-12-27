// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbQueueItem, PlaylistSuggestionSource } from '@boardsesh/queue';

// Queueing a climb or changing the one on the wall ends the way back to a video. The solo setup of
// queue-provider-play-next: no session, so nothing goes out.

const ws = vi.hoisted(() => ({
  client: {
    on: vi.fn(() => vi.fn()),
    subscribe: vi.fn(() => vi.fn()),
  },
}));

const graph = vi.hoisted(() => ({ execute: vi.fn() }));
const http = vi.hoisted(() => ({ request: vi.fn() }));

const activeBoard = vi.hoisted(() => ({
  stored: {
    uuid: 'board-1',
    slug: 'board-1',
    ownerId: 'owner-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,2',
    name: 'Test board',
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    isOwned: true,
    angle: 40,
    isAngleAdjustable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: false,
    canEdit: false,
  } satisfies UserBoard,
  getStoredActiveBoard: vi.fn(),
}));

const queueMutations = vi.hoisted(() => ({
  // Typed args so the assertions read the wire position directly.
  addQueueItem: vi.fn(async (_item: ClimbQueueItem, _position?: number) => {}),
  reorderQueueItem: vi.fn(async (_uuid: string, _oldIndex: number, _newIndex: number) => {}),
  removeQueueItem: vi.fn(async () => {}),
  setCurrentClimb: vi.fn(async () => {}),
  mirrorCurrentClimb: vi.fn(async () => {}),
  publishPlaybackState: vi.fn(async () => {}),
  setQueue: vi.fn(
    async (_queue: ClimbQueueItem[], _current?: ClimbQueueItem | null, _historyCount?: number | null) => {},
  ),
  replaceQueueItem: vi.fn(async (_uuid: string, _item: ClimbQueueItem) => {}),
  reportWallDisconnect: vi.fn(async () => {}),
  confirmClimbOnWall: vi.fn(async () => {}),
  setSessionBoardSerial: vi.fn(async () => {}),
  setSessionBoardPath: vi.fn(async () => {}),
  wasUuidExplicitlyRemoved: vi.fn((_uuid: string) => false),
}));

const sessionStore = vi.hoisted(() => ({
  getStoredSessionId: vi.fn(async (): Promise<string | null> => null),
  setStoredSessionId: vi.fn(async () => {}),
  clearStoredSessionId: vi.fn(async () => {}),
  getStoredCreatedSessionId: vi.fn(async (): Promise<string | null> => null),
  setStoredCreatedSessionId: vi.fn(async () => {}),
  clearStoredCreatedSessionId: vi.fn(async () => {}),
}));

type StoredSnapshot = {
  queue: ClimbQueueItem[];
  currentClimbQueueItem: ClimbQueueItem | null;
  playlistSuggestionSource: PlaylistSuggestionSource | null;
  savedAt: string;
};
const queueSnapshotStore = vi.hoisted(() => ({
  getStoredQueueSnapshot: vi.fn(async (): Promise<StoredSnapshot | null> => null),
  getQueueSnapshotGeneration: () => 0,
  setStoredQueueSnapshot: vi.fn(async () => {}),
  clearStoredQueueSnapshot: vi.fn(async () => {}),
}));

const snackbar = vi.hoisted(() => ({ showQueueAddedSnackbar: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  AppState: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'test-correlation-id' }));
vi.mock('@boardsesh/graphql-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/graphql-client')>()),
  execute: graph.execute,
}));
vi.mock('@boardsesh/queue-react', () => ({
  useQueueMutations: () => queueMutations,
}));
vi.mock('@boardsesh/play-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/play-view')>()),
  emitWallConfirm: vi.fn(),
}));
vi.mock('../../lib/graphql/ws-client', () => ({ getWsClient: () => ws.client }));
vi.mock('../../lib/session-store', () => sessionStore);
vi.mock('../../lib/queue-snapshot-store', () => queueSnapshotStore);
vi.mock('../../lib/active-board-store', () => ({ getStoredActiveBoard: activeBoard.getStoredActiveBoard }));
vi.mock('../../lib/graphql/use-active-board', () => ({
  getActiveBoardWriteGeneration: () => 0,
  useActiveBoard: () => ({ data: activeBoard.stored }),
  useSetActiveBoard: () => vi.fn(async () => {}),
}));
vi.mock('../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: http.request }) }));
vi.mock('../../lib/analytics', () => ({ track: analytics.track, registerRenderSuperProperties: vi.fn() }));
vi.mock('../../lib/error-reporting', () => ({ reportError: vi.fn(), reportHandledError: vi.fn() }));
vi.mock('../toast-provider', () => ({ useToast: () => ({ showToast: toast.showToast }) }));
vi.mock('../queue-snackbar-provider', () => ({
  useQueueSnackbar: () => ({ showQueueAddedSnackbar: snackbar.showQueueAddedSnackbar }),
}));
// The cross-board gate needs router/query-client context this harness doesn't
// mount; pass every add through. The gate itself is covered by
// queue-provider-cross-board-add.test.tsx.
vi.mock('../queue/use-cross-board-add-gate', () => ({
  useCrossBoardAddGate: () => async () => ({ outcome: 'add' }),
}));
vi.mock('../party-profile-provider', () => ({
  usePartyProfile: () => ({ username: undefined, avatarUrl: undefined }),
}));

// The gym-sibling roster is a React Query hook and this harness mounts no
// QueryClient. An empty set means "no other wall in reach", which is what these
// tests are written against; the reachable-wall rule has its own coverage.
vi.mock('../queue/use-reachable-board-keys', () => ({
  useReachableBoardKeys: () => new Set<string>(),
}));
vi.mock('../queue/use-board-continuation-feed', () => ({ useBoardContinuationFeed: () => ({ climbs: [] }) }));

import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { keepWayBack, takeWayBack } from '../../lib/climb-videos/way-back';
import { usePlaySelectionController } from '../../components/play-drawer/use-play-selection-controller';
import { QueueProvider, useQueueActions } from '../queue-provider';

type Actions = ReturnType<typeof useQueueActions>;

const itemOf = (uuid: string): ClimbQueueItem => ({
  uuid: `item of ${uuid}`,
  climb: {
    uuid,
    name: 'Floats Your Boat',
    frames: 'p1r12',
    setter_username: 'setter',
    angle: 40,
    ascensionist_count: 0,
    difficulty: 'V3',
    quality_average: '3.0',
    stars: 3,
    difficulty_error: '0.3',
    benchmark_difficulty: null,
  },
});
const item = itemOf('climb-1');

describe('the way back to a video', () => {
  beforeEach(() => {
    activeBoard.getStoredActiveBoard.mockResolvedValue(activeBoard.stored);
  });

  it.each<[string, (actions: Actions) => unknown, boolean]>([
    ['queueing a climb', ({ addToQueue }) => addToQueue(item), false],
    ['Play next', ({ playNext }) => playNext({ item }), false],
    ['a new queue', ({ setQueue }) => setQueue([item], item), false],
    ['more for the queue', ({ appendQueueItems }) => appendQueueItems([item]), false],
    ['another climb on the wall', ({ setCurrentClimb }) => setCurrentClimb(item), false],
    ['Next', ({ nextClimb }) => nextClimb(), false],
    ['Previous', ({ previousClimb }) => previousClimb(), false],
    ['Next on the lock screen', ({ dispatchWidgetNavigation }) => dispatchWidgetNavigation(item, 'tap-1'), false],
    ['only reading the queue', ({ getQueueSnapshot }) => getQueueSnapshot(), true],
  ])('after %s', async (_what, does, isThere) => {
    const { result, unmount } = renderHook(() => useQueueActions(), { wrapper: QueueProvider });
    await act(async () => {});
    const token = keepWayBack(captureAuthCredentialGeneration(), () => {}) ?? '';
    await act(async () => void (await does(result.current)));
    expect(takeWayBack(token) !== null).toBe(isThere);
    unmount();
  });

  // The drawer opened on a climb to look at, and they swipe to the next one, with the real queue behind it.
  it.each([
    ['stays after a swipe to another climb, which only looks', false, true],
    ['ends with a swipe that puts the climb on the wall they are driving', true, false],
  ])('%s', async (_what, driving, isThere) => {
    const setPreview = vi.fn();
    const useDrawer = () => {
      const { setCurrentClimb, previousClimb, nextClimb } = useQueueActions();
      return usePlaySelectionController({
        openTarget: null,
        viewer: 'member',
        showBoardMismatch: false,
        preview: {
          drawerPreviewItem: item,
          drawerPreviewSuggestionSource: null,
          setDrawerPreviewItem: setPreview,
          setDrawerPreviewSuggestionSource: vi.fn(),
          setDrawerPreviewIsWallClimb: vi.fn(),
          setSharedBrowseLatched: vi.fn(),
        },
        queue: { currentClimbQueueItem: null, setCurrentClimb, previousClimb, nextClimb },
        similarTrack: { boardKey: 'kilter:1:10:1,2', committedBoardKey: 'kilter:1:10:1,2', label: 'Similar climbs' },
        navigation: {
          navigationState: { prevItem: null, nextItem: itemOf('climb-2') },
          nextPreviewSource: null,
          previousPreviewSource: null,
          browseByDefault: false,
          driving,
          previewOnOtherBoard: false,
        },
        chrome: {
          clearMirror: vi.fn(),
          restoreMirror: vi.fn(),
          setIsTickBarActive: vi.fn(),
          setActiveSubDrawer: vi.fn(),
        },
        confirmation: {
          busyWallConfirmArmed: false,
          browseLatchActive: false,
          wallClimbUuid: null,
          displayedClimbUuid: 'climb-1',
          wallUuidAtLatchStartRef: { current: null },
          setBusyWallConfirmArmed: vi.fn(),
          markLatchExit: vi.fn(),
        },
        hold: { heldQueueItemUuid: null, putHeldClimbOnWall: vi.fn() },
        onNavigationStep: vi.fn(),
      });
    };
    const { result, unmount } = renderHook(useDrawer, { wrapper: QueueProvider });
    await act(async () => {});
    const token = keepWayBack(captureAuthCredentialGeneration(), () => {}) ?? '';
    await act(async () => result.current.handleNext('swipe'));
    // It did swipe, one way or the other.
    expect(setPreview).toHaveBeenLastCalledWith(driving ? null : expect.objectContaining({ uuid: 'item of climb-2' }));
    expect(takeWayBack(token) !== null).toBe(isThere);
    unmount();
  });
});
