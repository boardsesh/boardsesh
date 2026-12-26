// @vitest-environment jsdom
// How often the Logbook's list re-renders, and which list props keep their
// identity. A real FlashList re-renders rows only when `data`, `renderItem` or
// `extraData` change, so a stable `renderItem` and `keyExtractor` across a
// filter change, and no render at all per keystroke, are what keep the visible
// rows still while the climber types or taps a capsule.
const tickList = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('../../climb-videos/use-videos-on-logs', () => import('./no-videos-on-logs'));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => tickList.open }));
const deletes = vi.hoisted(() => ({
  pending: new Set<string>(),
  actions: { getDeleteScope: () => 'scope', scheduleDelete: () => true },
}));
vi.mock('../../../providers/logbook-delete-provider', () => ({
  usePendingLogbookDeletes: () => deletes.pending,
  useLogbookDeleteActions: () => deletes.actions,
}));
import './helpers/no-log-videos';
import { act, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Capsule } from '../../filter-capsules/CapsuleRow.types';

type ListProps = { data: unknown[]; renderItem: unknown; keyExtractor: unknown; getItemType: unknown };

const list = vi.hoisted(() => ({ renders: [] as ListProps[] }));
// Stable stand-ins, as the real providers give: a fresh function per render
// here would fail the identity checks for the mock's sake, not the tab's.
const providers = vi.hoisted(() => ({
  getClimbActions: vi.fn(),
  confirm: vi.fn(async () => false),
  push: vi.fn(),
}));
const captured = vi.hoisted(() => ({
  capsules: [] as Capsule[],
  sheet: null as null | { onNameChange: (text: string) => void },
}));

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
  isPending: false,
  isError: false,
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
}));
const flatFeed = vi.hoisted(() => ({
  data: { pages: [{ userAscentsFeed: { items: [], totalCount: 0 } }] },
  isPending: false,
  isError: false,
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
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
    list.renders.push(props);
    return createElement('div', { 'data-testid': 'flash-list' });
  },
}));
// react-i18next hands back the same `t` until the language changes.
const translation = vi.hoisted(() => ({ t: (key: string) => key, i18n: { language: 'en-US' } }));
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('../../filter-capsules/CapsuleRow', () => ({
  CapsuleRow: ({ capsules }: { capsules: Capsule[] }) => {
    captured.capsules = capsules;
    return null;
  },
}));
vi.mock('../LogbookFacetRail', () => ({ LogbookFacetRail: () => null }));
vi.mock('../../search/FilterTokenRow', () => ({ FilterTokenRow: () => null }));
vi.mock('../LogbookFilterSheet', () => ({
  LogbookFilterSheet: (props: { onNameChange: (text: string) => void }) => {
    captured.sheet = props;
    return null;
  },
}));
vi.mock('../LogbookRow', () => ({ LogbookRow: () => null }));
vi.mock('../LogbookDayDivider', () => ({ LogbookDayDivider: () => null, LogbookWallSubDivider: () => null }));
vi.mock('../LogbookEntryChooserSheet', () => ({ LogbookEntryChooserSheet: () => null }));
vi.mock('../LogbookEditSheet', () => ({ LogbookEditSheet: () => null }));
vi.mock('../BoardLinkPrompt', () => ({ BoardLinkPrompt: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../PressableSurface', () => ({ PressableSurface: () => null }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useUserAscentsFeed: () => flatFeed,
  useUserGroupedAscentsFeed: () => groupedFeed,
  useGrades: () => ({ data: undefined }),
}));
vi.mock('../use-logbook-board-options', () => ({ useLogbookBoardOptions: () => [] }));
vi.mock('../../../lib/logbook-pinned-chips-store', () => ({
  useLogbookPinnedChips: () => ({
    pinned: ['grade', 'status', 'date', 'angle', 'sort'],
    loaded: true,
    isPinned: () => true,
    togglePin: vi.fn(),
  }),
}));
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
vi.mock('../../../hooks/use-end-reached-while-focused');
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useFocusEffect: () => {} }));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: vi.fn() }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ renderBoardToPlaylistConfig: vi.fn() }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: vi.fn() }));
const drawerHost = vi.hoisted(() => ({ getClimbActions: providers.getClimbActions }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => drawerHost }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => providers.confirm }));
vi.mock('@tanstack/react-query', () => ({
  onlineManager: { isOnline: () => true, subscribe: () => () => {} },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => undefined }));

import { resetTodayForTests } from '../../../hooks/use-today';
import { LogbookTab } from '../LogbookTab';

function capsule(key: string) {
  const found = captured.capsules.find((candidate) => candidate.key === key);
  if (!found) {
    throw new Error(`no capsule "${key}"`);
  }
  return found;
}

async function renderTab() {
  const view = render(createElement(LogbookTab, { userId: 'climber-1' }));
  // Let the persisted prefs hydrate so the feed opens.
  await act(async () => {
    await Promise.resolve();
  });
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 5, 30, 10, 0, 0));
  resetTodayForTests();
  list.renders = [];
  captured.capsules = [];
  captured.sheet = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('LogbookTab list renders', () => {
  it('keeps renderItem, keyExtractor and the rows across a filter change whose results are not back yet', async () => {
    await renderTab();
    const before = list.renders.at(-1);
    expect(before?.data).toHaveLength(2);
    const rendersBefore = list.renders.length;

    const status = capsule('status');
    if (status.kind !== 'menu') {
      throw new Error('status is a menu capsule');
    }
    act(() => status.onSelect('sends'));

    // One commit for the filter change.
    expect(list.renders.length - rendersBefore).toBe(1);
    const after = list.renders.at(-1);
    expect(after?.renderItem).toBe(before?.renderItem);
    expect(after?.keyExtractor).toBe(before?.keyExtractor);
    expect(after?.getItemType).toBe(before?.getItemType);
    expect(after?.data).toBe(before?.data);
  });

  it('renders nothing per keystroke in the name field, and once when the term commits', async () => {
    await renderTab();
    const filters = capsule('filters');
    if (filters.kind !== 'sheet') {
      throw new Error('filters is a sheet capsule');
    }
    act(() => filters.onPress());
    const before = list.renders.at(-1);
    const rendersBefore = list.renders.length;

    act(() => captured.sheet?.onNameChange('c'));
    act(() => captured.sheet?.onNameChange('cr'));
    act(() => captured.sheet?.onNameChange('cri'));
    expect(list.renders.length).toBe(rendersBefore);

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(list.renders.length - rendersBefore).toBe(1);
    expect(list.renders.at(-1)?.renderItem).toBe(before?.renderItem);
  });

  it('keeps renderItem across unrelated re-renders of the tab', async () => {
    const view = await renderTab();
    const before = list.renders.at(-1);
    const rendersBefore = list.renders.length;
    view.rerender(createElement(LogbookTab, { userId: 'climber-1' }));
    const after = list.renders.at(-1);
    // The list really drew again, so the identity checks compare two renders.
    expect(list.renders.length - rendersBefore).toBe(1);
    expect(after?.renderItem).toBe(before?.renderItem);
    expect(after?.data).toBe(before?.data);
  });
});
