// @vitest-environment jsdom
// The list-play hook has its own suite; here it gets the rows in order, and every row its tap.
vi.mock('../../../lib/climb-videos/videos-on-logs', () => ({ videosOnLogs: async () => new Map() }));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({
  useTickListActivation: (options: TickListOptions) => {
    tickList.options = options;
    return tickList.open;
  },
}));
vi.mock('../../../providers/logbook-delete-provider', () => ({
  usePendingLogbookDeletes: () => new Set(pendingDeletes.uuids),
  useLogbookDeleteActions: () => ({
    getDeleteScope: () => 'scope',
    scheduleDelete: (request: { uuids: readonly string[]; onSuccess?: (uuid: string) => void }) => {
      for (const uuid of request.uuids) {
        pendingDeletes.uuids.add(uuid);
        deleteTick.mutate(uuid, {
          onSuccess: () => {
            pendingDeletes.uuids.delete(uuid);
            request.onSuccess?.(uuid);
          },
        });
      }
      return true;
    },
  }),
}));
vi.mock('../../AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('../../../hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { render, act } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Grouped-mode contract: in date-ordered views the tab renders (climb, day)
// groups as single rows — best outcome carries the row, tries sum — and
// edit/delete on a multi-entry group routes through the day-entries chooser
// (never acting on the whole group).
const analytics = vi.hoisted(() => ({ track: vi.fn() }));
const deleteTick = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }));
const pendingDeletes = vi.hoisted(() => ({ uuids: new Set<string>() }));
const dialog = vi.hoisted(() => ({ confirm: vi.fn<(options: unknown) => Promise<boolean>>(async () => false) }));
const toast = vi.hoisted(() => ({ showToast: vi.fn() }));
const haptics = vi.hoisted(() => ({ hapticSelection: vi.fn(), hapticSuccess: vi.fn(), hapticError: vi.fn() }));

// Capture the per-row onDeleteRequest LogbookTab wires up, so the test can fire
// a delete without a real list renderer.
const row = vi.hoisted(() => ({
  requestDelete: null as ((method: 'swipe' | 'a11y') => void) | null,
  requestEdit: null as (() => void) | null,
  props: null as Record<string, unknown> | null,
}));
const mountedRows = vi.hoisted(() => ({ log: [] as Array<Record<string, unknown>> }));
const chooser = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
const editSheet = vi.hoisted(() => ({ ascent: null as { uuid: string } | null }));
const flagState = vi.hoisted(() => ({ groupingKill: undefined as boolean | undefined }));

const GROUP_ITEMS = [
  {
    uuid: 'tick-send',
    climbUuid: 'climb-1',
    status: 'send',
    attemptCount: 2,
    quality: 4,
    comment: null,
    climbedAt: '2026-06-15T12:00:00.000Z',
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    boardDisplayName: 'Test Board',
  },
  {
    uuid: 'tick-burn',
    climbUuid: 'climb-1',
    status: 'attempt',
    attemptCount: 3,
    quality: null,
    comment: null,
    climbedAt: '2026-06-15T10:00:00.000Z',
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    boardDisplayName: 'Test Board',
  },
];
type TickListOptions = {
  sourceId: string;
  label: string;
  rows: readonly { uuid: string }[];
  hasMore?: boolean;
  listKey?: string;
  loadMore?: () => Promise<{ rows: readonly { uuid: string }[]; hasMore: boolean }>;
};
const tickList = vi.hoisted(() => ({ open: vi.fn(), options: undefined as TickListOptions | undefined }));
const groupedFeed = vi.hoisted(() => ({
  data: {
    pages: [
      {
        userGroupedAscentsFeed: {
          groups: [] as unknown[],
          totalCount: 1,
          hasMore: false,
        },
      },
    ],
  },
  isPending: false,
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
}));
const flatFeed = vi.hoisted(() => ({
  data: { pages: [] as unknown[] },
  isPending: false,
  isRefetching: false,
  isFetchingNextPage: false,
  hasNextPage: false,
  refetch: vi.fn(),
  fetchNextPage: vi.fn(),
}));

vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));

// ReadableColumn pads by the side safe area; a portrait phone has none.
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  RefreshControl: () => null,
  Pressable: () => null,
  useWindowDimensions: () => ({ fontScale: 1, width: 375, height: 800 }),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
    hairlineWidth: 1,
  },
  Platform: { OS: 'ios', select: (specifics: Record<string, unknown>) => specifics.ios ?? specifics.default },
}));

// Render every list row through renderItem so the mocked LogbookRow mounts and
// captures its onDeleteRequest.
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
  }: {
    data: Array<unknown>;
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
  }) => createElement('div', null, ...data.map((item, index) => renderItem({ item, index }))),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('../LogbookRow', () => ({
  LogbookRow: (props: {
    onDeleteRequest?: (ascent: { uuid: string }, method: 'swipe' | 'a11y') => void;
    onEdit?: (ascent: { uuid: string }) => void;
    ascent: { uuid: string };
  }) => {
    row.props = props as unknown as Record<string, unknown>;
    mountedRows.log.push(props as unknown as Record<string, unknown>);
    row.requestDelete = props.onDeleteRequest ? (method) => props.onDeleteRequest?.(props.ascent, method) : null;
    row.requestEdit = props.onEdit ? () => props.onEdit?.(props.ascent) : null;
    return createElement('div');
  },
}));
vi.mock('../LogbookEntryChooserSheet', () => ({
  LogbookEntryChooserSheet: (props: Record<string, unknown>) => {
    chooser.props = props;
    return createElement('div');
  },
}));
vi.mock('../LogbookDayDivider', () => ({ LogbookDayDivider: () => null }));
vi.mock('../BoardLinkPrompt', () => ({ BoardLinkPrompt: () => null }));
vi.mock('../LogbookEditSheet', () => ({
  LogbookEditSheet: ({ ascent }: { ascent: { uuid: string } | null }) => {
    editSheet.ascent = ascent;
    return null;
  },
}));
vi.mock('../LogbookFilterSheet', () => ({ LogbookFilterSheet: () => null }));
// The capsule row's inputs, reduced to fixed values: these suites drive rows.
vi.mock('../use-logbook-board-options', () => ({ useLogbookBoardOptions: () => [] }));
vi.mock('../../../hooks/use-today', () => ({ useToday: () => new Date(2026, 5, 30) }));
vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v' }) }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../../lib/logbook-pinned-chips-store', () => ({
  useLogbookPinnedChips: () => ({ pinned: [], loaded: true, isPinned: () => false, togglePin: vi.fn() }),
}));
vi.mock('../../../lib/haptics', () => haptics);
vi.mock('../../../theme/ios-colors', () => ({ iosSystemColors: { black: '#000' } }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useUserAscentsFeed: () => flatFeed,
  useUserGroupedAscentsFeed: () => groupedFeed,
  useGrades: () => ({ data: [] }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({
  opacity: { disabled: 0.5 },
  spacing: {},
  borderRadius: {},
}));
vi.mock('../../../providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }), useFocusEffect: () => {} }));
vi.mock('../../../lib/tick-to-climb', () => ({ tickToClimb: vi.fn() }));
vi.mock('../../../lib/playlists/board-details-for-playlist', () => ({ getBoardConfigForPlaylist: vi.fn() }));
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ openPlayDrawer: vi.fn(), getClimbActions: vi.fn() }),
}));
vi.mock('@boardsesh/board-react', () => ({ useDeleteTick: () => deleteTick }));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => dialog.confirm }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => toast }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => (key === 'logbook-grouping-kill' ? flagState.groupingKill : undefined),
}));

import { LogbookTab } from '../LogbookTab';

// handleDeleteRequest runs a fire-and-forget async chain; a macrotask turn
// drains ALL of its pending microtasks (counting Promise.resolve() flushes is
// brittle — it breaks whenever an await is added to the chain).
async function fireDeleteRequest(method: 'swipe' | 'a11y') {
  await act(async () => {
    row.requestDelete?.(method);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  analytics.track.mockClear();
  deleteTick.mutate.mockClear();
  pendingDeletes.uuids.clear();
  deleteTick.mutate.mockImplementation((_uuid: string, mutateOptions?: { onSuccess?: () => void }) => {
    mutateOptions?.onSuccess?.();
  });
  dialog.confirm.mockClear();
  dialog.confirm.mockImplementation(async () => true);
  toast.showToast.mockClear();
  haptics.hapticError.mockClear();
  row.requestDelete = null;
  row.requestEdit = null;
  flagState.groupingKill = undefined;
  row.props = null;
  mountedRows.log = [];
  chooser.props = null;
  editSheet.ascent = null;
  tickList.open.mockReset();
  tickList.options = undefined;
  groupedFeed.fetchNextPage.mockReset();
  groupedFeed.hasNextPage = false;
  groupedFeed.data.pages[0].userGroupedAscentsFeed.groups = [
    { key: 'climb-1-2026-06-15', climbUuid: 'climb-1', date: '2026-06-15', items: GROUP_ITEMS },
  ];
});

describe('LogbookTab grouped mode', () => {
  it('renders the group as one row: best outcome carries it, tries sum', () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));
    expect(row.props).not.toBeNull();
    // Best outcome = the send, even though the burn is also in the group.
    expect((row.props?.ascent as { uuid: string }).uuid).toBe('tick-send');
    // 2 + 3 tries across the day.
    expect(row.props?.groupTries).toBe(5);
  });

  it('routes delete on a multi-entry group through the chooser, then deletes the picked tick', async () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');

    // No direct confirm — the chooser opens instead.
    expect(dialog.confirm).not.toHaveBeenCalled();
    expect(chooser.props).not.toBeNull();
    expect(chooser.props?.intent).toBe('delete');

    // Picking the burn routes to the guarded delete for THAT tick.
    const onPickDelete = chooser.props?.onPick as ((entry: { uuid: string }) => void) | undefined;
    expect(onPickDelete).toBeDefined();
    await act(async () => {
      onPickDelete?.(GROUP_ITEMS[1]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }));
    expect(deleteTick.mutate).toHaveBeenCalledWith('tick-burn', expect.anything());

    // Sequential-delete flow: the sheet stays open with the deleted entry
    // pruned (down to a single entry) so the next delete needs no reopen.
    const remaining = chooser.props?.entries as Array<{ uuid: string }>;
    expect(remaining.map((entry) => entry.uuid)).toEqual(['tick-send']);

    // Deleting the last entry empties the group and the sheet closes itself:
    // no re-render of the (cleared) capture stub means no sheet remounted.
    chooser.props = null;
    const onPickLast = onPickDelete;
    await act(async () => {
      onPickLast?.(GROUP_ITEMS[0]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(deleteTick.mutate).toHaveBeenCalledWith('tick-send', expect.anything());
    expect(chooser.props).toBeNull();
  });

  it('drops an entry from the chooser while it waits out Undo, so the next pick deletes the next tick', async () => {
    // The owner holds every delete in its Undo window: nothing commits here.
    deleteTick.mutate.mockImplementation(() => {});
    const { rerender } = render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');
    const onPick = chooser.props?.onPick as ((entry: { uuid: string }) => void) | undefined;
    await act(async () => {
      onPick?.(GROUP_ITEMS[1]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    rerender(createElement(LogbookTab, { userId: 'user-1' }));
    const remaining = chooser.props?.entries as Array<{ uuid: string }>;
    expect(remaining.map((entry) => entry.uuid)).toEqual(['tick-send']);

    const onPickNext = chooser.props?.onPick as ((entry: { uuid: string }) => void) | undefined;
    await act(async () => {
      onPickNext?.(GROUP_ITEMS[0]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(deleteTick.mutate).toHaveBeenCalledTimes(2);
    expect(deleteTick.mutate).toHaveBeenLastCalledWith('tick-send', expect.anything());

    // Both entries pending: the emptied sheet closes itself.
    chooser.props = null;
    rerender(createElement(LogbookTab, { userId: 'user-1' }));
    expect(chooser.props).toBeNull();
  });

  it('Delete all confirms once with the count, then deletes every entry and closes the chooser', async () => {
    deleteTick.mutate.mockImplementation(() => {});
    const { rerender } = render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');
    const onDeleteAll = chooser.props?.onDeleteAll as (() => void) | undefined;
    expect(onDeleteAll).toBeDefined();
    await act(async () => {
      onDeleteAll?.();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dialog.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: 'mobile.logbook.deleteAllTitle',
        confirmLabel: 'mobile.logbook.deleteAll',
        destructive: true,
      }),
    );
    expect(deleteTick.mutate.mock.calls.map(([uuid]) => uuid)).toEqual(['tick-send', 'tick-burn']);

    chooser.props = null;
    rerender(createElement(LogbookTab, { userId: 'user-1' }));
    expect(chooser.props).toBeNull();
  });

  it('Delete all deletes nothing when the confirm is declined', async () => {
    dialog.confirm.mockImplementationOnce(async () => false);
    render(createElement(LogbookTab, { userId: 'user-1' }));
    await fireDeleteRequest('swipe');
    await act(async () => {
      (chooser.props?.onDeleteAll as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(deleteTick.mutate).not.toHaveBeenCalled();
    expect((chooser.props?.entries as Array<{ uuid: string }>).length).toBe(2);
  });

  it('routes edit on a multi-entry group through the chooser to the edit sheet', async () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await act(async () => {
      row.requestEdit?.();
    });
    expect(chooser.props?.intent).toBe('edit');

    const onPickEdit = chooser.props?.onPick as ((entry: { uuid: string }) => void) | undefined;
    expect(onPickEdit).toBeDefined();
    await act(async () => {
      onPickEdit?.(GROUP_ITEMS[0]);
    });
    expect(editSheet.ascent?.uuid).toBe('tick-send');
    expect(deleteTick.mutate).not.toHaveBeenCalled();
  });

  it('keeps the chooser open with all entries when the confirm is cancelled, ready for another pick', async () => {
    dialog.confirm.mockImplementationOnce(async () => false);
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');
    const onPickCancelled = chooser.props?.onPick as ((entry: { uuid: string }) => void) | undefined;
    expect(onPickCancelled).toBeDefined();
    await act(async () => {
      onPickCancelled?.(GROUP_ITEMS[1]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(dialog.confirm).toHaveBeenCalled();
    expect(deleteTick.mutate).not.toHaveBeenCalled();

    // Cancel keeps the sheet open, nothing pruned — and deleteFlowActiveRef
    // reset, so picking again goes straight back to a (now accepted) confirm.
    const entriesAfterCancel = chooser.props?.entries as Array<{ uuid: string }>;
    expect(entriesAfterCancel.map((entry) => entry.uuid)).toEqual(['tick-send', 'tick-burn']);
    await act(async () => {
      onPickCancelled?.(GROUP_ITEMS[1]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(deleteTick.mutate).toHaveBeenCalledWith('tick-burn', expect.anything());
  });

  it('re-arms the delete flow after the chooser is dismissed without a pick', async () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');
    expect(chooser.props).not.toBeNull();

    // Dismiss without picking: nothing deletes, no confirm fires. The stub only
    // captures on render, so clear it to make the reopen below provable.
    const onDismiss = chooser.props?.onDismiss as (() => void) | undefined;
    expect(onDismiss).toBeDefined();
    await act(async () => {
      onDismiss?.();
    });
    chooser.props = null;
    expect(dialog.confirm).not.toHaveBeenCalled();
    expect(deleteTick.mutate).not.toHaveBeenCalled();

    // The chooserOpenRef guard reset — a fresh gesture opens the chooser again.
    // Read via a local: the `= null` above narrows chooser.props for the rest
    // of the scope, and TS can't see the re-render repopulating it.
    await fireDeleteRequest('swipe');
    const reopenedProps = chooser.props as Record<string, unknown> | null;
    expect(reopenedProps).not.toBeNull();
    expect(reopenedProps?.intent).toBe('delete');
  });

  it('re-arms the edit flow after the edit chooser is dismissed without a pick', async () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await act(async () => {
      row.requestEdit?.();
    });
    expect(chooser.props?.intent).toBe('edit');

    const onDismissEdit = chooser.props?.onDismiss as (() => void) | undefined;
    expect(onDismissEdit).toBeDefined();
    await act(async () => {
      onDismissEdit?.();
    });
    chooser.props = null;
    expect(editSheet.ascent).toBeNull();

    // chooserOpenRef reset — the next edit gesture opens the chooser again.
    await act(async () => {
      row.requestEdit?.();
    });
    const reopenedEditChooser = chooser.props as Record<string, unknown> | null;
    expect(reopenedEditChooser).not.toBeNull();
    expect(reopenedEditChooser?.intent).toBe('edit');
  });

  it('splits mirrored ascents into their own row within a same-day group', () => {
    // Tension/Decoy: the mirrored orientation is its own problem — it must not
    // sum tries with the normal ascent or steal the row's mirror tag.
    groupedFeed.data.pages[0].userGroupedAscentsFeed.groups = [
      {
        key: 'climb-1-2026-06-15',
        climbUuid: 'climb-1',
        date: '2026-06-15',
        items: [
          { ...GROUP_ITEMS[0], isMirror: false },
          { ...GROUP_ITEMS[1], isMirror: true },
        ],
      },
    ];
    render(createElement(LogbookTab, { userId: 'user-1' }));

    const rowsByMirror = mountedRows.log.map((rowProps) => {
      const ascent = rowProps.ascent as { isMirror: boolean; status: string };
      return { isMirror: ascent.isMirror, status: ascent.status, groupTries: rowProps.groupTries };
    });
    expect(rowsByMirror).toHaveLength(2);
    expect(rowsByMirror).toContainEqual({ isMirror: false, status: 'send', groupTries: 2 });
    expect(rowsByMirror).toContainEqual({ isMirror: true, status: 'attempt', groupTries: 3 });
  });

  it('splits a same-day backend group into one row per angle', () => {
    // The backend groups by (climb, day) only; the client re-buckets by
    // (climb, LOCAL day, angle) — a day spent on both 40° and 45° must render
    // two honest rows, each with its own outcome and per-angle tries.
    groupedFeed.data.pages[0].userGroupedAscentsFeed.groups = [
      {
        key: 'climb-1-2026-06-15',
        climbUuid: 'climb-1',
        date: '2026-06-15',
        items: [GROUP_ITEMS[0], { ...GROUP_ITEMS[1], angle: 45 }],
      },
    ];
    render(createElement(LogbookTab, { userId: 'user-1' }));

    const rowsByAngle = mountedRows.log.map((rowProps) => {
      const ascent = rowProps.ascent as { angle: number; status: string };
      return { angle: ascent.angle, status: ascent.status, groupTries: rowProps.groupTries };
    });
    expect(rowsByAngle).toHaveLength(2);
    expect(rowsByAngle).toContainEqual({ angle: 40, status: 'send', groupTries: 2 });
    expect(rowsByAngle).toContainEqual({ angle: 45, status: 'attempt', groupTries: 3 });
  });

  it('falls back to the flat feed when the grouping kill switch flag is on', () => {
    flagState.groupingKill = true;
    render(createElement(LogbookTab, { userId: 'user-1' }));

    // groupedMode is off: rows come from the (empty) flat feed, so no grouped
    // row mounts — the group in the grouped fixture is ignored entirely.
    expect(row.requestDelete).toBeNull();
    expect(row.requestEdit).toBeNull();
  });

  it('acts directly when the group has a single entry', async () => {
    groupedFeed.data.pages[0].userGroupedAscentsFeed.groups = [
      { key: 'solo', climbUuid: 'climb-1', date: '2026-06-15', items: [GROUP_ITEMS[0]] },
    ];
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await fireDeleteRequest('swipe');

    expect(chooser.props).toBeNull();
    expect(deleteTick.mutate).toHaveBeenCalledWith('tick-send', expect.anything());
  });

  it('opens the edit sheet directly for a single-entry group, skipping the chooser', async () => {
    groupedFeed.data.pages[0].userGroupedAscentsFeed.groups = [
      { key: 'solo', climbUuid: 'climb-1', date: '2026-06-15', items: [GROUP_ITEMS[0]] },
    ];
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await act(async () => {
      row.requestEdit?.();
    });

    expect(chooser.props).toBeNull();
    expect(editSheet.ascent?.uuid).toBe('tick-send');
  });
});

// Issue #6665: a logbook row plays from the logbook, in the order it shows.
describe('LogbookTab row taps', () => {
  it('hands the list-play hook the rows on screen and wires its tap onto each', () => {
    render(createElement(LogbookTab, { userId: 'user-1' }));

    expect(tickList.options).toMatchObject({
      sourceId: 'logbook:user-1',
      label: 'playView.track.logbook',
      hasMore: false,
    });
    // One row per group: its best entry, which is what the row shows.
    expect(tickList.options?.rows.map(({ uuid }) => uuid)).toEqual(['tick-send']);
    expect(row.props?.onActivate).toBe(tickList.open);
  });

  it('pages on through the grouped feed, rebuilding rows the way the screen does', async () => {
    groupedFeed.hasNextPage = true;
    const olderItem = {
      ...GROUP_ITEMS[0],
      uuid: 'tick-older',
      climbUuid: 'climb-2',
      climbedAt: '2026-06-01T12:00:00.000Z',
    };
    groupedFeed.fetchNextPage.mockResolvedValueOnce({
      isError: false,
      hasNextPage: false,
      data: {
        pages: [
          groupedFeed.data.pages[0],
          {
            userGroupedAscentsFeed: {
              groups: [{ key: 'older', climbUuid: 'climb-2', date: '2026-06-01', items: [olderItem] }],
              totalCount: 2,
              hasMore: false,
            },
          },
        ],
      },
    });
    render(createElement(LogbookTab, { userId: 'user-1' }));

    const loaded = await tickList.options?.loadMore?.();

    expect(groupedFeed.fetchNextPage).toHaveBeenCalledWith({ cancelRefetch: false });
    expect(loaded?.rows.map(({ uuid }) => uuid)).toEqual(['tick-send', 'tick-older']);
    expect(loaded?.hasMore).toBe(false);
  });

  it('fails the page when the feed does, so the track ends where it is', async () => {
    groupedFeed.hasNextPage = true;
    groupedFeed.fetchNextPage.mockResolvedValueOnce({ isError: true, error: new Error('offline'), hasNextPage: true });
    render(createElement(LogbookTab, { userId: 'user-1' }));

    await expect(tickList.options?.loadMore?.()).rejects.toThrow('offline');
  });
});
