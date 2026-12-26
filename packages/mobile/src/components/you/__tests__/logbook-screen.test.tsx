// @vitest-environment jsdom
// The Logbook screen: `Logbook Opened` once per visit, the bar's search on the same debounce as the sheet's,
// owner-only actions, the privacy placard, a route scope that filters the query but is never saved, and the
// same list render guarantees as the Profile tab (logbook-tab-renders.test.tsx).
vi.mock('../../../lib/climb-videos/videos-on-logs', () => ({ videosOnLogs: async () => new Map() }));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => tickList.open }));
vi.mock('../../../providers/logbook-delete-provider', () => ({
  usePendingLogbookDeletes: () => deletes.pending,
  useLogbookDeleteActions: () => deletes.actions,
}));
import { act, render } from '@testing-library/react';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Capsule } from '../../filter-capsules/CapsuleRow.types';

type SheetProps = { onNameChange?: unknown; onReset: () => void };
type ListProps = {
  data: unknown[];
  renderItem: (info: { item: unknown }) => ReactNode;
  keyExtractor: unknown;
  getItemType: unknown;
};
type SearchField = { setText: (text: string) => void; blur: () => void; clearText: () => void };
type SearchOptions = {
  ref?: { current: SearchField | null };
  placement?: string;
  allowToolbarIntegration?: boolean;
  onChangeText?: (event: { nativeEvent: { text: string } }) => void;
};

const tickList = vi.hoisted(() => ({ open: vi.fn() }));
const deletes = vi.hoisted(() => ({
  pending: new Set<string>(),
  actions: { getDeleteScope: () => 'scope', scheduleDelete: () => true },
}));
const state = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  viewerId: 'climber-1' as string | undefined,
  privacy: { canViewActivity: true } as { canViewActivity: boolean } | undefined,
  auth: { isAuthenticated: true, isLoading: false },
}));
const captured = vi.hoisted(() => ({
  lists: [] as ListProps[],
  capsules: [] as Capsule[],
  tokens: [] as Array<{ key: string; label: string }>,
  screenOptions: [] as Array<{ title?: string; headerSearchBarOptions?: SearchOptions }>,
  sheet: null as null | SheetProps,
  editSheets: 0,
  emptyTitles: [] as string[],
  feedInputs: [] as unknown[],
}));
const providers = vi.hoisted(() => ({ getClimbActions: vi.fn(), confirm: vi.fn(async () => false), push: vi.fn() }));
const groupedFeed = vi.hoisted(() => ({
  data: {
    pages: [
      {
        userGroupedAscentsFeed: {
          groups: [
            {
              key: 'climb-1-2026-06-15',
              climbUuid: 'climb-1',
              date: '2026-06-15',
              items: [
                {
                  uuid: 'tick-1',
                  climbUuid: 'climb-1',
                  status: 'send',
                  attemptCount: 1,
                  climbedAt: '2026-06-15T12:00:00.000Z',
                  boardType: 'kilter',
                  layoutId: 1,
                  angle: 40,
                  boardDisplayName: 'Test Board',
                },
              ],
            },
          ],
          totalCount: 1,
          hasMore: false,
        },
      },
    ],
  },
  status: 'success',
  fetchStatus: 'idle',
  isPending: false,
  isError: false,
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
}));
// A non-date sort reads the flat feed; an empty one is enough here.
const flatFeed = vi.hoisted(() => ({
  ...groupedFeed,
  data: { pages: [{ userAscentsFeed: { items: [], totalCount: 0, hasMore: false } }] },
}));
const publicProfile = vi.hoisted(() => ({
  data: { id: 'climber-2', displayName: 'Alex' },
  status: 'success',
  fetchStatus: 'idle',
  isPending: false,
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('../../../lib/analytics', () => ({ track: vi.fn() }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  RefreshControl: () => null,
  useWindowDimensions: () => ({ fontScale: 1, width: 375, height: 800 }),
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
  },
  Pressable: () => null,
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: ListProps) => {
    captured.lists.push(props);
    return null;
  },
}));
const translation = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: 'en-US' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => state.params,
  useRouter: () => ({ push: vi.fn() }),
  useFocusEffect: () => {},
  Stack: {
    Screen: ({ options }: { options: (typeof captured.screenOptions)[number] }) => {
      captured.screenOptions.push(options);
      return null;
    },
  },
}));
vi.mock('../../filter-capsules/CapsuleRow', () => ({
  CapsuleRow: ({ capsules }: { capsules: Capsule[] }) => {
    captured.capsules = capsules;
    return null;
  },
}));
vi.mock('../LogbookFacetRail', () => ({ LogbookFacetRail: () => null }));
vi.mock('../../search/FilterTokenRow', () => ({
  FilterTokenRow: ({ tokens }: { tokens: Array<{ key: string; label: string }> }) => {
    captured.tokens = tokens;
    return null;
  },
}));
vi.mock('../LogbookFilterSheet', () => ({
  LogbookFilterSheet: (props: SheetProps) => {
    captured.sheet = props;
    return null;
  },
}));
vi.mock('../LogbookRow', () => ({ LogbookRow: () => null }));
vi.mock('../LogbookDayDivider', () => ({ LogbookDayDivider: () => null, LogbookWallSubDivider: () => null }));
vi.mock('../LogbookEntryChooserSheet', () => ({ LogbookEntryChooserSheet: () => null }));
vi.mock('../LogbookEditSheet', () => ({
  LogbookEditSheet: () => {
    captured.editSheets += 1;
    return null;
  },
}));
vi.mock('../BoardLinkPrompt', () => ({ BoardLinkPrompt: () => null }));
// The session list (logbook-sessions) is its own suite; the flag is off here.
vi.mock('../logbook-sessions/use-logbook-session-list', () => ({
  useLogbookSessionList: () => ({ rows: [], stickyHeaderIndices: [], renderItem: () => null, overlay: null }),
}));
vi.mock('../logbook-sessions/LogbookSessionsScreenView', () => ({ LogbookSessionsScreenView: () => null }));
vi.mock('../logbook-sessions/LogbookViewOptionsSheet', () => ({ LogbookViewOptionsSheet: () => null }));
vi.mock('../../ChromeIconButton', () => ({ ChromeIconButton: () => null }));
vi.mock('../../../lib/logbook-view-options', () => ({
  useLogbookViewOptions: () => [
    { combineRepeats: true, headerDetails: true, headerSocial: true, gradeStrip: false, tickTime: false },
    () => {},
  ],
}));
vi.mock('../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => {
    captured.emptyTitles.push(title);
    return null;
  },
}));
vi.mock('../../../lib/user-blocks/use-blocked-users', () => ({ useIsBlocked: () => false }));
vi.mock('../../user-blocks/BlockedProfile', () => ({ BlockedProfile: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
const profileQuery = vi.hoisted(() => ({
  get data() {
    return state.viewerId ? { id: state.viewerId } : undefined;
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => profileQuery,
  usePublicProfile: () => publicProfile,
  useUserAscentsFeed: () => flatFeed,
  useUserGroupedAscentsFeed: (_userId: string, input: unknown) => {
    captured.feedInputs.push(input);
    return groupedFeed;
  },
  useGrades: () => ({ data: undefined }),
}));
// The privacy gate reads the profile from its own module.
vi.mock('../../../lib/graphql/hooks/use-social', () => ({ usePublicProfile: () => publicProfile }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({
  useProfilePrivacy: () => ({ data: state.privacy, isLoading: false, refetch: vi.fn() }),
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => state.auth }));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: undefined, isLoading: false }),
}));
vi.mock('../use-logbook-board-options', () => ({ useLogbookBoardOptions: () => [] }));
const pins = vi.hoisted(() => ({
  pinned: ['grade', 'status', 'date', 'angle', 'sort'],
  isPinned: () => true,
  togglePin: vi.fn(),
}));
vi.mock('../../../lib/logbook-pinned-chips-store', () => ({ useLogbookPinnedChips: () => pins }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
const scopedRouter = vi.hoisted(() => ({ push: providers.push }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => scopedRouter }));
vi.mock('../../../lib/logbook-prefs-store', () => ({
  loadLogbookPrefs: vi.fn(() => Promise.resolve(null)),
  saveLogbookPrefs: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({ opacity: { disabled: 0.5 }, spacing: {}, borderRadius: {} }));
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { black: '#000' } }));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: vi.fn() }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ renderBoardToPlaylistConfig: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
const drawerHost = vi.hoisted(() => ({ getClimbActions: providers.getClimbActions }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => drawerHost }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => providers.confirm }));
vi.mock('@tanstack/react-query', () => ({ onlineManager: { isOnline: () => true, subscribe: () => () => {} } }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => undefined }));

import { resetTodayForTests } from '../../../hooks/use-today';
import { track } from '../../../lib/analytics';
import { loadLogbookPrefs, saveLogbookPrefs } from '../../../lib/logbook-prefs-store';
import { LogbookScreen } from '../LogbookScreen';

async function renderScreen(params: Record<string, string>) {
  state.params = params;
  const view = render(createElement(LogbookScreen));
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

const searchOptions = () =>
  captured.screenOptions.findLast((options) => options.headerSearchBarOptions)?.headerSearchBarOptions;
const type = (text: string) => act(() => searchOptions()?.onChangeText?.({ nativeEvent: { text } }));
const tracked = (name: string) => vi.mocked(track).mock.calls.filter(([event]) => event === name);

function capsule(key: string): Capsule | undefined {
  return captured.capsules.find((candidate) => candidate.key === key);
}

function menu(key: string) {
  const found = capsule(key);
  if (found?.kind !== 'menu') {
    throw new Error(`${key} is a menu capsule`);
  }
  return found;
}

function sheetCapsule(key: string) {
  const found = capsule(key);
  if (found?.kind !== 'sheet') {
    throw new Error(`${key} is a sheet capsule`);
  }
  return found;
}

function firstEntryRow(): ReactElement<{ onEdit?: unknown; onDeleteRequest?: unknown }> {
  const latest = captured.lists.at(-1);
  const row = latest?.data.find((candidate) => (candidate as { type: string }).type === 'entry');
  const element = latest?.renderItem({ item: row });
  if (!isValidElement<{ onEdit?: unknown; onDeleteRequest?: unknown }>(element)) {
    throw new Error('no entry row');
  }
  return element;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 30, 10, 0, 0));
  resetTodayForTests();
  vi.mocked(track).mockClear();
  vi.mocked(loadLogbookPrefs).mockClear();
  vi.mocked(saveLogbookPrefs).mockClear();
  state.viewerId = 'climber-1';
  state.privacy = { canViewActivity: true };
  state.auth = { isAuthenticated: true, isLoading: false };
  pins.togglePin.mockClear();
  Object.assign(captured, { lists: [], capsules: [], tokens: [], screenOptions: [], sheet: null, editSheets: 0 });
  captured.emptyTitles = [];
  captured.feedInputs = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LogbookScreen', () => {
  it('fires Logbook Opened once, with the route source and ownership', async () => {
    const view = await renderScreen({ userId: 'climber-1', source: 'profile_card' });
    view.rerender(createElement(LogbookScreen));
    expect(tracked('Logbook Opened')).toEqual([['Logbook Opened', { source: 'profile_card', own: true }]]);
  });

  it("records another climber's logbook as not own, from an unnamed source", async () => {
    await renderScreen({ userId: 'climber-2', source: 'push' });
    expect(tracked('Logbook Opened')).toEqual([['Logbook Opened', { source: 'other', own: false }]]);
  });

  it('titles the bar and puts a stacked search field in it, not in the sheet', async () => {
    await renderScreen({ userId: 'climber-1' });
    expect(captured.screenOptions.at(-1)?.title).toBe('tabs.logbook');
    expect(searchOptions()).toMatchObject({ placement: 'stacked', allowToolbarIntegration: false });

    const filters = captured.capsules.find((candidate) => candidate.key === 'filters');
    act(() => (filters?.kind === 'sheet' ? filters.onPress() : undefined));
    expect(captured.sheet?.onNameChange).toBeUndefined();
  });

  it('commits the bar search on the shared debounce: no renders per keystroke, one Logbook Searched', async () => {
    await renderScreen({ userId: 'climber-1' });
    const before = captured.lists.at(-1);
    const rendersBefore = captured.lists.length;

    type('c');
    type('cr');
    type('cri');
    expect(captured.lists.length).toBe(rendersBefore);
    expect(tracked('Logbook Searched')).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(captured.lists.length - rendersBefore).toBe(1);
    expect(captured.lists.at(-1)?.renderItem).toBe(before?.renderItem);
    expect(tracked('Logbook Searched')).toEqual([['Logbook Searched', { length: 3, own: true }]]);
  });

  it('draws one list render per filter change, keeping renderItem, keyExtractor and rows', async () => {
    await renderScreen({ userId: 'climber-1' });
    const before = captured.lists.at(-1);
    const rendersBefore = captured.lists.length;
    const status = captured.capsules.find((candidate) => candidate.key === 'status');
    if (status?.kind !== 'menu') {
      throw new Error('status is a menu capsule');
    }
    act(() => status.onSelect('sends'));

    expect(captured.lists.length - rendersBefore).toBe(1);
    const after = captured.lists.at(-1);
    expect(after?.renderItem).toBe(before?.renderItem);
    expect(after?.keyExtractor).toBe(before?.keyExtractor);
    expect(after?.getItemType).toBe(before?.getItemType);
    expect(after?.data).toBe(before?.data);
  });

  it('offers edit, delete and the edit sheet on your own logbook only', async () => {
    const own = await renderScreen({ userId: 'climber-1' });
    expect(firstEntryRow().props.onEdit).toEqual(expect.any(Function));
    expect(firstEntryRow().props.onDeleteRequest).toEqual(expect.any(Function));
    expect(captured.editSheets).toBeGreaterThan(0);
    own.unmount();

    captured.editSheets = 0;
    await renderScreen({ userId: 'climber-2' });
    expect(firstEntryRow().props.onEdit).toBeUndefined();
    expect(firstEntryRow().props.onDeleteRequest).toBeUndefined();
    expect(captured.editSheets).toBe(0);
  });

  it("shows the private placard instead of a private climber's logbook", async () => {
    state.privacy = { canViewActivity: false };
    await renderScreen({ userId: 'climber-2' });
    expect(captured.emptyTitles).toContain('privacy.privateAccount');
    expect(captured.lists).toHaveLength(0);
    expect(captured.screenOptions.at(-1)?.title).toBe('tabs.logbook');
  });

  it('opens your own logbook whatever your privacy', async () => {
    state.privacy = { canViewActivity: false };
    await renderScreen({ userId: 'climber-1' });
    expect(captured.lists.length).toBeGreaterThan(0);
  });

  it('queries the route scope as filters and never touches the saved ones', async () => {
    await renderScreen({ userId: 'climber-1', period: 'month', month: '2026-12', boardType: 'kilter' });
    expect(captured.feedInputs.at(-1)).toMatchObject({
      boardType: 'kilter',
      fromDate: new Date(2026, 11, 1).toISOString(),
      toDate: new Date(2027, 0, 1).toISOString(),
    });
    const status = captured.capsules.find((candidate) => candidate.key === 'status');
    act(() => (status?.kind === 'menu' ? status.onSelect('sends') : undefined));
    expect(loadLogbookPrefs).not.toHaveBeenCalled();
    expect(saveLogbookPrefs).not.toHaveBeenCalled();
  });

  it('loads your saved filters when opened without a scope', async () => {
    await renderScreen({ userId: 'climber-1' });
    expect(loadLogbookPrefs).toHaveBeenCalledTimes(1);
  });

  it('keeps a board scope in the one capsule row, as December 2026 and the board, with no token row', async () => {
    await renderScreen({ userId: 'climber-1', period: 'month', month: '2026-12', boardType: 'kilter' });
    expect(captured.capsules.map((candidate) => candidate.key)).toEqual([
      'filters',
      'grade',
      'status',
      'date',
      'board',
      'angle',
      'sort',
    ]);
    expect(capsule('date')).toMatchObject({ label: 'December 2026', active: true });
    expect(capsule('board')).toMatchObject({ label: 'Kilter', active: true });
    expect(captured.tokens).toEqual([]);
    expect(pins.togglePin).not.toHaveBeenCalled();
  });

  it('never loads or saves filters on a scoped visit, whatever changes, and keeps it off once the scope is gone', async () => {
    const view = await renderScreen({ userId: 'climber-1', month: '2026-12', boardType: 'kilter' });
    act(() => menu('board').onSelect('all'));
    act(() => menu('date').onSelect('any'));
    act(() => menu('sort').onSelect('grade'));
    type('crimp');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    act(() => sheetCapsule('filters').onPress());
    act(() => captured.sheet?.onReset());
    view.unmount();
    expect(loadLogbookPrefs).not.toHaveBeenCalled();
    expect(saveLogbookPrefs).not.toHaveBeenCalled();
    expect(pins.togglePin).not.toHaveBeenCalled();
  });

  it('waits for the session to restore before deciding whose logbook it is', async () => {
    state.auth = { isAuthenticated: false, isLoading: true };
    const view = await renderScreen({ userId: 'climber-1', source: 'deep_link' });
    expect(tracked('Logbook Opened')).toHaveLength(0);
    expect(captured.lists).toHaveLength(0);

    state.auth = { isAuthenticated: true, isLoading: false };
    view.rerender(createElement(LogbookScreen));
    expect(tracked('Logbook Opened')).toEqual([['Logbook Opened', { source: 'deep_link', own: true }]]);
    expect(firstEntryRow().props.onEdit).toEqual(expect.any(Function));
  });

  it('never writes an older term over what the climber is still typing, and Reset empties the bar', async () => {
    await renderScreen({ userId: 'climber-1' });
    const field = { setText: vi.fn(), blur: vi.fn(), clearText: vi.fn() };
    const fieldRef = searchOptions()?.ref;
    if (!fieldRef) {
      throw new Error('the bar search field takes a ref');
    }
    fieldRef.current = field;

    type('cri');
    // "cri" commits, and a keystroke lands before the screen redraws with it.
    act(() => {
      vi.advanceTimersByTime(300);
      searchOptions()?.onChangeText?.({ nativeEvent: { text: 'crim' } });
    });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(field.setText).not.toHaveBeenCalled();

    act(() => sheetCapsule('filters').onPress());
    act(() => captured.sheet?.onReset());
    expect(field.setText).toHaveBeenCalledWith('');
  });
});
