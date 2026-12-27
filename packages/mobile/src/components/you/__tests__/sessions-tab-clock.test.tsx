// @vitest-environment jsdom
// The list-play hook has its own suite; here a tap only has to reach it.
// The workout data (#6903) has its own suites; these sessions carry no workout.
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../session/workout/use-session-workout-view', () => ({
  useSessionWorkoutView: () => undefined,
  useSessionWorkoutHeadlines: () => new Map(),
}));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
import { render, act } from '@testing-library/react';
import { createElement, useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Captures every `now` value SessionsTab feeds into the recency bucketing, plus
// the RefreshControl onRefresh handler the test fires. Regression guard for
// A5-you-profile-005: the Sessions clock must re-evaluate on pull-to-refresh
// (and on focus) instead of staying frozen at mount.
const captured = vi.hoisted(() => ({
  bucketNows: [] as number[],
  onRefresh: null as (() => void) | null,
  // Every prop the mounted list was given, and whether a list is mounted at all.
  listProps: undefined as Record<string, unknown> | undefined,
}));

const feed = vi.hoisted(() => ({
  data: {
    pages: [
      {
        sessionGroupedFeed: {
          sessions: [
            {
              sessionId: 's1',
              sessionType: 'party',
              participants: [],
              totalSends: 1,
              totalFlashes: 0,
              totalAttempts: 0,
              tickCount: 1,
              gradeDistribution: [],
              boardTypes: [],
              socialEntityType: 'session',
              socialEntityId: 's1',
              firstTickAt: '2026-06-04T09:00:00.000Z',
              lastTickAt: '2026-06-04T09:00:00.000Z',
              upvotes: 0,
              downvotes: 0,
              voteScore: 0,
              commentCount: 0,
            },
          ],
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

// openClimbInPlayDrawer builds a preview queue item via climbToQueueItem, which
// pulls expo-crypto's randomUUID — stub it so the native module isn't loaded.
vi.mock('expo-crypto', () => ({ randomUUID: () => 'preview-uuid' }));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  // Expose onRefresh so the test can fire a pull-to-refresh without a real list.
  RefreshControl: ({ onRefresh }: { onRefresh?: () => void }) => {
    captured.onRefresh = onRefresh ?? null;
    return null;
  },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));

vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: { refreshControl?: ReactNode }) => {
    captured.listProps = props;
    return createElement('div', { 'data-list': 'true' }, props.refreshControl);
  },
}));

// SessionsTab now opens climbs through the play drawer, so it imports the drawer
// host (which transitively pulls expo-crypto / expo-modules-core — unavailable
// once react-native is fully mocked above). Stub the host so the import graph
// stays light and the clock behaviour under test is unaffected.
vi.mock('../../../providers/drawer-host-provider', () => ({
  useDrawerHost: () => ({ openPlayDrawer: vi.fn() }),
}));

// Capture the injected clock; return a single section so a header renders.
vi.mock('../../../lib/feed-time-buckets', () => ({
  bucketSessionsByRecency: (sessions: Array<{ sessionId: string }>, now: number) => {
    captured.bucketNows.push(now);
    return sessions.length > 0 ? [{ bucket: 'today', sessions }] : [];
  },
  dedupeSessionsById: (sessions: unknown[]) => sessions,
}));

vi.mock('../../../hooks/use-end-reached-while-focused');
// Run the focus effect once on mount (mirrors first focus, runs after render —
// not during it — so a setNow inside the effect can't loop). The test asserts
// on the refresh-driven change.
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: vi.fn(), navigate: vi.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => effect(), []);
  },
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../SessionFeedCard', () => ({ SessionFeedCard: () => null }));
vi.mock('../SessionsFeedHeader', () => ({ SessionsFeedHeader: () => null }));
vi.mock('../FeedSectionLabel', () => ({ FeedSectionLabel: () => null }));
vi.mock('../CommentSheet', () => ({ CommentSheet: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Card', () => ({
  Card: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useSessionGroupedFeed: () => feed,
  useBulkVoteSummaries: () => ({ data: [] }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({
  spacing: { 2: 8, 3: 12, 4: 16, 5: 20 },
  borderRadius: { full: 999, md: 8 },
}));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));

import { SessionsTab } from '../SessionsTab';
import { createScrollEdgeBackdrop, type ScrollEdgeBackdrop } from '../../../hooks/use-scroll-edge-backdrop';

beforeEach(() => {
  captured.bucketNows = [];
  captured.onRefresh = null;
  captured.listProps = undefined;
  feed.isPending = false;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SessionsTab clock (A5-you-profile-005)', () => {
  it('re-evaluates `now` on pull-to-refresh so buckets track the wall clock', () => {
    vi.setSystemTime(new Date('2026-06-04T23:50:00.000Z'));
    render(createElement(SessionsTab, { userId: 'user-1' }));

    const mountNow = captured.bucketNows.at(-1);
    expect(mountNow).toBe(Date.parse('2026-06-04T23:50:00.000Z'));
    expect(captured.onRefresh).not.toBeNull();

    // Advance the wall clock past midnight, then pull to refresh.
    vi.setSystemTime(new Date('2026-06-05T00:10:00.000Z'));
    act(() => {
      captured.onRefresh?.();
    });

    // With the fix, refreshing updates `now`; without it `now` stays frozen at
    // mount and this stays equal to mountNow.
    const refreshedNow = captured.bucketNows.at(-1);
    expect(refreshedNow).toBe(Date.parse('2026-06-05T00:10:00.000Z'));
    expect(refreshedNow).not.toBe(mountNow);
  });
});

// On iOS 26 the Profile tab's segmented control floats over this list. The list
// tells the header, through a store, when its rows are under the control.
describe('SessionsTab list under the floating profile header', () => {
  const SCROLL_LISTENERS = [
    'onScroll',
    'onScrollBeginDrag',
    'onScrollEndDrag',
    'onMomentumScrollBegin',
    'onMomentumScrollEnd',
  ] as const;
  const scrollListTo = (scrollEdge: ScrollEdgeBackdrop, offsetY: number) =>
    scrollEdge.listProps.onScroll({ nativeEvent: { contentOffset: { x: 0, y: offsetY } } } as Parameters<
      ScrollEdgeBackdrop['listProps']['onScroll']
    >[0]);

  it("gives its list every one of the store's scroll listeners", () => {
    const scrollEdge = createScrollEdgeBackdrop();
    render(createElement(SessionsTab, { userId: 'user-1', scrollEdge }));

    for (const listener of SCROLL_LISTENERS) {
      expect(captured.listProps?.[listener]).toBe(scrollEdge.listProps[listener]);
    }
  });

  // Under an opaque header the screen passes no store.
  it('gives its list no scroll listeners without a store', () => {
    render(createElement(SessionsTab, { userId: 'user-1' }));

    for (const listener of SCROLL_LISTENERS) {
      expect(captured.listProps?.[listener]).toBeUndefined();
    }
  });

  // The loading skeleton replaces the list. What the list had scrolled under the
  // header must go with it, or the blur stays on over the skeleton.
  it('puts the store at rest when its loading branch takes the list away', () => {
    const scrollEdge = createScrollEdgeBackdrop();
    const { container, rerender } = render(createElement(SessionsTab, { userId: 'user-1', scrollEdge }));
    act(() => scrollListTo(scrollEdge, 400));
    expect(scrollEdge.isScrolledUnder()).toBe(true);

    feed.isPending = true;
    rerender(createElement(SessionsTab, { userId: 'user-1', scrollEdge }));

    expect(container.querySelector('[data-list]')).toBeNull();
    expect(scrollEdge.isScrolledUnder()).toBe(false);
  });
});
