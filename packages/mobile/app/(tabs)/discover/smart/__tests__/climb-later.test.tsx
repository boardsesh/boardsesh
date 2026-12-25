// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import type { Climb } from '@boardsesh/queue';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { PlaylistDetailViewProps } from '../../../../../src/components/playlist';
import type { PlaylistRenderBoard } from '../../../../../src/lib/playlists/use-playlist-render-board';

// Climb later on the smart list screen, over the real saves store and the real
// list hook. The list's drawing and the filter session have tests of their own.

type ActivationOptions = {
  sourceId: string;
  label?: string;
  allClimbs: Climb[];
  viewOnlyBoard: (climb: Climb) => PlaylistRenderBoard | null;
  fetchPage: (args: {
    page: number;
    pageSize: number;
    board: PlaylistRenderBoard;
    signal: AbortSignal;
  }) => Promise<{ climbs: Climb[] }>;
};
const mocks = vi.hoisted(() => ({
  params: { type: 'CLIMB_LATER' } as { type: string; source?: string },
  isAuthenticated: true,
  page: {
    climbs: [] as unknown[],
    totalCount: 0,
    unfilteredCount: null,
    notOnPhoneCount: undefined as number | undefined,
  },
  queryOptions: null as Record<string, unknown> | null,
  activation: null as unknown,
  view: null as unknown,
  viewInput: undefined as { sortBy: string } | undefined,
  request: vi.fn(),
  showToast: vi.fn(),
  takeOff: vi.fn(),
  putOn: vi.fn(),
  onClear: vi.fn(),
  track: vi.fn(),
}));
const HOMEWALL: PlaylistRenderBoard = vi.hoisted(() => ({
  boardName: 'kilter',
  layoutId: 8,
  sizeId: 17,
  setIds: '26,27',
  angle: 40,
}));

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => mocks.params,
  useRouter: () => ({ push: vi.fn() }),
  useNavigationContainerRef: () => ({
    isReady: () => true,
    getRootState: () => ({ key: 'app', index: 0, routes: [{ name: '(tabs)' }] }),
  }),
  router: { push: vi.fn() },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { angle?: number; count?: number }) => {
      const told = options?.angle ?? options?.count;
      return told === undefined ? key : `${key}(${told})`;
    },
  }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
}));
vi.mock('../../../../../src/lib/analytics', () => ({ track: mocks.track }));
vi.mock('@boardsesh/playlists-react', () => ({
  smartPlaylistGeometryKey: () => null,
  useSmartPlaylistCounts: () => ({ data: undefined }),
  useMyDraftClimbCount: () => ({ data: undefined }),
  useSmartPlaylist: (options: Record<string, unknown>) => {
    mocks.queryOptions = options;
    return {
      query: { isLoading: false, isError: false, refetch: vi.fn(), data: { pages: [mocks.page] } },
      allClimbs: mocks.page.climbs,
      meta: { climbCount: mocks.page.totalCount, userName: 'Climber' },
    };
  },
}));
vi.mock('../../../../../src/hooks/use-climb-filter-session', () => ({
  useClimbFilterSession: () => ({
    state: {
      querySelection: { filters: {}, boardFilters: {}, name: '', sort: { sortBy: 'position', sortOrder: 'asc' } },
      activeFilterCount: 0,
      sheetProps: null,
    },
    actions: { clearFilters: vi.fn(), openFilters: vi.fn() },
  }),
}));
vi.mock('../../../../../src/lib/playlists/smart-list-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/lib/playlists/smart-list-view')>()),
  smartListViewInput: () => mocks.viewInput,
}));
vi.mock('../../../../../src/components/ClimbFilterSheet', () => ({ ClimbFilterSheet: () => null }));
vi.mock('../../../../../src/lib/playlist-pinned-chips-store', () => ({ playlistPinnedChipsStore: {} }));
vi.mock('../../../../../src/lib/playlists/playlist-sort-memory', () => ({
  readListSort: () => ({ sortBy: 'position', sortOrder: 'asc' }),
  writeListSort: vi.fn(),
}));
vi.mock('../../../../../src/lib/last-search-store', () => ({ boardConfigKey: () => 'board' }));
vi.mock('../../../../../src/hooks/use-personal-grades', () => ({ usePersonalGradesActive: () => false }));
vi.mock('../../../../../src/lib/graphql/hooks/search-grade-source', () => ({
  useSearchGradeSourceActive: () => false,
}));
vi.mock('../../../../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
}));
vi.mock('../../../../../src/providers/queue-provider', () => ({ useIsSharedSession: () => false }));
vi.mock('../../../../../src/providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../../src/hooks/use-tell', () => ({ useTell: () => vi.fn() }));
vi.mock('../../../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
vi.mock('../../../../../src/lib/graphql/hooks', () => ({ useProfile: () => ({ data: { id: 'viewer' } }) }));
vi.mock('../../../../../src/hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'viewer' }) }));
vi.mock('../../../../../src/lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({
    data: { uuid: 'mine', boardType: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 40 },
  }),
}));
vi.mock('../../../../../src/lib/graphql/use-auth-token', () => ({ useAuthToken: () => ({ isLoading: false }) }));
vi.mock('../../../../../src/lib/graphql/offline-request', () => ({ offlineAwareRequest: mocks.request }));
vi.mock('../../../../../src/lib/playlists/use-playlist-render-board', () => ({
  usePlaylistRenderBoard: () => ({ renderBoard: HOMEWALL }),
}));
// By board type is enough here; the real rule is in saved-climb-view.test.
vi.mock('../../../../../src/lib/playlists/playlist-climb-render-board', () => ({
  resolvePlaylistClimbRenderBoard: (climb: Climb) => {
    const fits = climb.boardType === 'kilter';
    return {
      renderBoard: fits
        ? HOMEWALL
        : { boardName: climb.boardType, layoutId: climb.layoutId, sizeId: 6, setIds: '12', angle: climb.angle },
      incompatible: !fits,
    };
  },
}));
vi.mock('../../../../../src/lib/boards/climb-render-board', () => ({
  formatRenderBoardLabel: (board: PlaylistRenderBoard) => `board:${board.boardName}`,
}));
vi.mock('../../../../../src/lib/playlists/use-playlist-activation', () => ({
  usePlaylistActivation: (options: ActivationOptions) => {
    mocks.activation = options;
    return { activate: vi.fn(), addToQueue: { queue: vi.fn(), pendingPlacement: null } };
  },
}));
vi.mock('../../../../../src/lib/climb-later/climb-later-session', () => ({
  takeOffClimbLater: mocks.takeOff,
  putOnClimbLater: mocks.putOn,
}));
vi.mock('../../../../../src/components/climb-later/use-clear-climb-later', () => ({
  useClearClimbLater: () => mocks.onClear,
}));
vi.mock('../../../../../src/components/climb-later/ClimbLaterListMenu', () => ({
  ClimbLaterListMenu: ({ hasSent }: { hasSent: boolean }) =>
    createElement('button', null, hasSent ? 'list-menu with sent' : 'list-menu'),
}));
vi.mock('../../../../../src/components/climb-later/ClimbLaterListBusy', () => ({
  ClimbLaterListBusy: () => createElement('i', null, 'list-busy'),
}));
vi.mock('../../../../../src/components/my-climbs/MyClimbsSegmentBar', () => ({ MyClimbsSegmentBar: () => null }));
vi.mock('../../../../../src/components/my-climbs/use-my-climbs-drafts', () => ({
  useMyClimbsDrafts: () => ({ query: {}, climbs: [], totalCount: 0 }),
}));
vi.mock('../../../../../src/components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../../../src/components/Button', () => ({ Button: () => null }));
vi.mock('../../../../../src/components/Icon', () => ({ Icon: () => null }));
vi.mock('../../../../../src/components/ClimbListRowSkeleton', () => ({ ClimbListRowSkeleton: () => null }));
vi.mock('../../../../../src/components/playlist', () => ({
  SKELETON_PLACEHOLDERS: [],
  PlaylistStateHeader: () => null,
  PlaylistFilterBar: () => null,
  PlaylistDetailView: (props: PlaylistDetailViewProps) => {
    mocks.view = props;
    return createElement('div', null, props.noticeSlot, props.actions?.(false));
  },
}));

import {
  setClimbLaterClearing,
  setClimbLaterCounting,
} from '../../../../../src/lib/climb-later/climb-later-clear-state';
import SmartPlaylistDetail from '../[type]';

const listView = () => mocks.view as PlaylistDetailViewProps;
const activation = () => mocks.activation as ActivationOptions;

const climbOn = (boardType: string, layoutId: number, uuid: string, angle: number) =>
  ({ uuid, name: uuid, boardType, layoutId, angle, statsAngle: angle }) as unknown as Climb;
const HOMEWALL_CLIMB = climbOn('kilter', 8, 'on-my-wall', 40);
const TENSION_CLIMB = climbOn('tension', 10, 'elsewhere', 45);
const saveOf = (climb: Climb, angle: number): ClimbLaterSave => ({
  boardType: climb.boardType ?? '',
  climbUuid: climb.uuid,
  angle,
  isMirror: false,
  savedAt: '2026-12-01T10:00:00.000Z',
});
const SENT = 'library.smart.climbLater.sent';
const HOMEWALL_SAVE = saveOf(HOMEWALL_CLIMB, 25);
const TENSION_SAVE = saveOf(TENSION_CLIMB, 30);

function holdSaves(saves: ClimbLaterSave[]) {
  climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp());
}
function listClimbs(climbs: Climb[], notOnPhoneCount?: number) {
  mocks.page = { climbs, totalCount: climbs.length, unfilteredCount: null, notOnPhoneCount };
}

beforeEach(() => {
  mocks.params = { type: 'CLIMB_LATER', source: 'climbs_menu' };
  mocks.isAuthenticated = true;
  mocks.view = null;
  mocks.viewInput = undefined;
  mocks.request.mockReset().mockResolvedValue({ smartPlaylist: { climbs: [], hasMore: false, totalCount: 0 } });
  mocks.showToast.mockReset();
  mocks.takeOff.mockReset();
  mocks.putOn.mockReset();
  mocks.track.mockReset();
  holdSaves([HOMEWALL_SAVE, TENSION_SAVE]);
  listClimbs([HOMEWALL_CLIMB, TENSION_CLIMB]);
});
afterEach(() => {
  climbLaterStore.reset();
  setClimbLaterClearing(false);
});

describe('Climb later', () => {
  it('opens under its own name, without saying whose it is', () => {
    render(<SmartPlaylistDetail />);
    expect(mocks.queryOptions).toMatchObject({
      smartPlaylistType: 'CLIMB_LATER',
      activeBoardInput: { activeBoardName: 'kilter', activeAngle: 40 },
    });
    expect(listView().hero).toMatchObject({ name: 'library.smart.climbLater.title', climbCount: 2 });
    expect(listView().hero.subtitle).toBeUndefined();
    expect(activation().label).toBe('library.smart.climbLater.title');
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith('Smart Playlist Opened', {
      type: 'CLIMB_LATER',
      source: 'climbs_menu',
    });
  });

  it("opens a climb that fits at the wall's angle, any other as it was saved", () => {
    render(<SmartPlaylistDetail />);
    const [onMyWall, elsewhere] = listView().climbs;
    expect(onMyWall).toMatchObject({ angle: 40 });
    expect(activation().viewOnlyBoard(onMyWall)).toBeNull();
    expect(elsewhere).toMatchObject({ angle: 30, statsAngle: 45 });
    expect(activation().viewOnlyBoard(elsewhere)).toMatchObject({ boardName: 'tension', angle: 30 });
    // The same climbs the player walks, or a tap would open the undecorated one.
    expect(activation().allClimbs).toBe(listView().climbs);
  });

  it('says where a climb goes and the angle it was saved at, only when that is news', () => {
    render(<SmartPlaylistDetail />);
    const { detailText } = listView().entryRows!;
    const tension = { ...HOMEWALL, boardName: 'tension', angle: 30 };
    expect(detailText(HOMEWALL_CLIMB, { board: HOMEWALL, fits: true })).toBe('library.smart.climbLater.savedAt(25)');
    expect(detailText(HOMEWALL_CLIMB, { board: { ...HOMEWALL, angle: 25 }, fits: true })).toBeUndefined();
    expect(detailText(TENSION_CLIMB, { board: tension, fits: false })).toBe(
      'board:tension · library.smart.climbLater.savedAt(30)',
    );
  });

  // Sorted or filtered, the list is asked for the climber's own board.
  it.each([
    ['in its own order', undefined],
    ['sorted', { sortBy: 'difficulty' }],
  ])("walks the climbs of a climb's own board when it is not the climber's: %s", async (_label, viewInput) => {
    mocks.viewInput = viewInput;
    mocks.request.mockResolvedValue({ smartPlaylist: { climbs: [TENSION_CLIMB], hasMore: false, totalCount: 1 } });
    render(<SmartPlaylistDetail />);
    const page = await activation().fetchPage({
      page: 0,
      pageSize: 20,
      board: { boardName: 'tension', layoutId: 10, sizeId: 6, setIds: '12', angle: 30 },
      signal: new AbortController().signal,
    });
    expect(mocks.request.mock.calls[0][1].input).toMatchObject({ type: 'CLIMB_LATER', boardName: 'tension' });
    // Swiped to, a climb is as it was saved too.
    expect(page.climbs[0]).toMatchObject({ angle: 30 });
  });
});

describe('Remove from Climb later', () => {
  it('takes the climb off and offers Undo, which puts the same save back', () => {
    mocks.takeOff.mockReturnValue({ tap: {}, removed: TENSION_SAVE });
    render(<SmartPlaylistDetail />);
    act(() => listView().entryRows!.onRemove(TENSION_CLIMB));
    expect(mocks.takeOff).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ boardType: 'tension', climbUuid: 'elsewhere' }),
      'list',
      expect.any(Function),
    );
    const [message, , , undo] = mocks.showToast.mock.calls[0];
    expect(message).toBe('climbLater.removedFrom');
    expect(undo.label).toBe('climbLater.undo');
    undo.onPress();
    expect(mocks.putOn).toHaveBeenCalledExactlyOnceWith(TENSION_SAVE, 'list', expect.any(Function));
  });

  it('says why when the climb came back', () => {
    mocks.takeOff.mockReturnValue({ tap: {}, removed: TENSION_SAVE });
    render(<SmartPlaylistDetail />);
    act(() => listView().entryRows!.onRemove(TENSION_CLIMB));
    const onFailure = mocks.takeOff.mock.calls[0][2];
    onFailure('failed');
    expect(mocks.showToast).toHaveBeenLastCalledWith('climbLater.errors.notRemoved', 'error');
    onFailure('full');
    expect(mocks.showToast).toHaveBeenLastCalledWith('climbLater.errors.full', 'error');
  });

  it('claims nothing when nobody is signed in to take it off for', () => {
    mocks.takeOff.mockReturnValue(null);
    render(<SmartPlaylistDetail />);
    act(() => listView().entryRows!.onRemove(TENSION_CLIMB));
    expect(mocks.showToast).not.toHaveBeenCalled();
  });
});

describe('an empty Climb later', () => {
  it('says what the list is for, with nothing to clear', () => {
    holdSaves([]);
    listClimbs([]);
    const { queryByText } = render(<SmartPlaylistDetail />);
    expect(listView().emptyState).toMatchObject({
      title: 'library.smart.climbLater.empty.title',
      supporting: 'library.smart.climbLater.empty.supporting',
    });
    expect(queryByText('list-menu')).toBeNull();
  });

  it('says climbs are being taken off while they are, and offers no second clear', () => {
    holdSaves([]);
    listClimbs([]);
    const { queryByText } = render(<SmartPlaylistDetail />);
    act(() => setClimbLaterClearing(true));
    expect(listView().emptyState?.title).toBe('library.smart.climbLater.clear.running');
    act(() => setClimbLaterClearing(false));
    expect(listView().emptyState?.title).toBe('library.smart.climbLater.empty.title');
    expect(queryByText(/list-menu/)).toBeNull();
  });

  it('says so above the rows too, which are about to go', () => {
    const { queryByText } = render(<SmartPlaylistDetail />);
    expect(queryByText('list-menu')).toBeTruthy();
    act(() => setClimbLaterClearing(true));
    expect(queryByText('library.smart.climbLater.clear.running')).toBeTruthy();
    expect(queryByText('list-menu')).toBeNull();
  });
});

it('shows that it works from the tap on, in the header and above the rows, with no menu to tap again', () => {
  const { queryByText } = render(<SmartPlaylistDetail />);
  expect(queryByText('list-busy')).toBeNull();
  act(() => setClimbLaterCounting(true));
  expect(queryByText('library.smart.climbLater.clear.counting')).toBeTruthy();
  expect(queryByText('list-busy')).toBeTruthy();
  expect(queryByText('list-menu')).toBeNull();
  act(() => setClimbLaterCounting(false));
  expect(queryByText('list-menu')).toBeTruthy();
});

describe('a climb the climber has sent', () => {
  const send = (climb: Climb) =>
    act(() =>
      climbLaterStore.noteTick({ boardType: climb.boardType ?? '', climbUuid: climb.uuid }, { status: 'flash' }),
    );

  it('keeps its row and its place, and says it is sent first', () => {
    render(<SmartPlaylistDetail />);
    const uuids = () => listView().climbs.map(({ uuid }) => uuid);
    const before = uuids();
    const tension = { ...HOMEWALL, boardName: 'tension', angle: 30 };
    send(HOMEWALL_CLIMB);
    send(TENSION_CLIMB);
    const { detailText } = listView().entryRows!;
    expect(detailText(HOMEWALL_CLIMB, { board: { ...HOMEWALL, angle: 25 }, fits: true })).toBe(SENT);
    expect(detailText(TENSION_CLIMB, { board: tension, fits: false })).toBe(
      `${SENT} · board:tension · library.smart.climbLater.savedAt(30)`,
    );
    expect(uuids()).toEqual(before);
  });

  it('brings Remove sent climbs into the menu, and leaves with it', () => {
    const { getByText, queryByText } = render(<SmartPlaylistDetail />);
    expect(getByText('list-menu')).toBeTruthy();
    send(HOMEWALL_CLIMB);
    expect(getByText('list-menu with sent')).toBeTruthy();
    act(() => climbLaterStore.dropClimbs([{ boardType: 'kilter', climbUuid: HOMEWALL_CLIMB.uuid }]));
    expect(queryByText('list-menu with sent')).toBeNull();
    expect(getByText('list-menu')).toBeTruthy();
  });
});

describe('Climb later with no signal', () => {
  it('counts the climbs on boards the phone has no copy of, above the ones it has', () => {
    listClimbs([HOMEWALL_CLIMB], 1);
    const { getByText } = render(<SmartPlaylistDetail />);
    expect(getByText('library.smart.climbLater.notOnPhone(1)')).toBeTruthy();
  });

  it('never calls the list empty when the climbs are only missing from the phone', () => {
    listClimbs([], 2);
    render(<SmartPlaylistDetail />);
    expect(listView().emptyState).toMatchObject({
      title: 'library.smart.climbLater.empty.notOnPhoneTitle',
      supporting: 'library.smart.climbLater.notOnPhone(2)',
    });
  });
});

describe('a Climb later link', () => {
  it("shows the reader's own list, whoever sent it", () => {
    render(<SmartPlaylistDetail />);
    expect(mocks.queryOptions).toMatchObject({ userId: 'viewer', tokenLoading: false });
  });

  it('asks a signed-out reader to sign in, and reads nothing', () => {
    mocks.isAuthenticated = false;
    const { getByText } = render(<SmartPlaylistDetail />);
    expect(getByText('library.signInBanner.title')).toBeTruthy();
    expect(mocks.queryOptions).toMatchObject({ tokenLoading: true });
    expect(mocks.view).toBeNull();
  });

  it('says there is no such list on a server without Climb later', () => {
    climbLaterStore.reset();
    climbLaterStore.markUnsupported();
    listClimbs([]);
    const { getByText } = render(<SmartPlaylistDetail />);
    expect(getByText('library.smart.notFound.title')).toBeTruthy();
    expect(mocks.view).toBeNull();
  });
});

it('opens from a link to the old liked list', () => {
  mocks.params = { type: 'LIKED_CLIMBS' };
  render(<SmartPlaylistDetail />);
  expect(mocks.queryOptions).toMatchObject({ smartPlaylistType: 'CLIMB_LATER' });
  expect(listView().hero).toMatchObject({ name: 'library.smart.climbLater.title', climbCount: 2 });
});

it('adds nothing to any other smart list', () => {
  mocks.params = { type: 'FIVE_STARS' };
  render(<SmartPlaylistDetail />);
  expect(listView()).toMatchObject({ entryRows: undefined, actions: undefined, noticeSlot: undefined });
  expect(listView().climbs).toBe(mocks.page.climbs);
});
