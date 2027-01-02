// @vitest-environment jsdom
//
// Issue #6665: a session's climb plays from the session's climbs, like a row of
// any list. The list-play hook has its own suite; here the screen only has to
// hand it a log of each, in order, and wire its tap onto every row.
import { render } from '@testing-library/react';
import { createContext, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type TickListOptions = { sourceId: string; label: string; rows: readonly { uuid: string }[] };

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  options: undefined as TickListOptions | undefined,
  rowProps: [] as { row: { key: string }; participantById: unknown; onOpenClimb: unknown }[],
  noBeta: [],
  noActions: {},
  session: null as null | Record<string, unknown>,
  routeId: 'session-1',
  lead: undefined as undefined | { onEdit: unknown; isDaily: boolean; title: string },
  editSheetRendered: false,
  setOptions: vi.fn(),
  isPending: false,
}));

vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({
  useTickListActivation: (options: TickListOptions) => {
    mocks.options = options;
    return mocks.open;
  },
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: { create: (styles: unknown) => styles },
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ sessionId: mocks.routeId }),
  useNavigation: () => ({ setOptions: mocks.setOptions }),
}));
vi.mock('expo-router/react-navigation', () => ({ HeaderHeightContext: createContext(undefined) }));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    ListHeaderComponent,
  }: {
    data: unknown[];
    renderItem: (info: { item: unknown; index: number }) => ReactNode;
    ListHeaderComponent?: ReactNode;
  }) => createElement('div', null, ListHeaderComponent, ...data.map((item, index) => renderItem({ item, index }))),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@boardsesh/profile-stats', () => ({ formatTickAbsoluteTime: () => 'Oct 1, 2026' }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../lib/env', () => ({
  WEB_BASE_URL: 'https://staging.boardsesh.com',
  BACKEND_URL: 'https://backend.staging.boardsesh.com',
}));
vi.mock('../../ShareIconButton', () => ({
  ShareIconButton: (props: { url: string; accessibilityLabel: string; prewarmOgImageUrl?: string }) =>
    createElement('button', {
      'aria-label': props.accessibilityLabel,
      'data-url': props.url,
      'data-og': props.prewarmOgImageUrl,
    }),
}));
vi.mock('../../you/CommentSheet', () => ({ CommentSheet: () => null }));
vi.mock('../page/SessionPageLead', () => ({
  SessionPageLead: (props: NonNullable<typeof mocks.lead>) => {
    mocks.lead = props;
    return null;
  },
}));
vi.mock('../../../hooks/use-header-actions', () => ({ ownHeaderRight: (headerRight: unknown) => ({ headerRight }) }));
vi.mock('../page/SessionLight', () => ({ SessionLight: () => null, usePageColor: () => '#000000' }));
vi.mock('../../playlist/PlaylistCollapsedHeaderBar', () => ({ PlaylistCollapsedHeaderBar: () => null }));
vi.mock('react-native-reanimated', () => ({
  default: { View: () => null },
  useSharedValue: (value: unknown) => ({ value }),
  useAnimatedStyle: () => ({}),
}));
vi.mock('../SessionEditSheet', () => ({
  SessionEditSheet: () => {
    mocks.editSheetRendered = true;
    return null;
  },
}));
vi.mock('../climbs/SessionClimbsItem', () => ({
  SessionClimbsItem: (props: (typeof mocks.rowProps)[number]) => {
    mocks.rowProps.push(props);
    return null;
  },
}));
vi.mock('../beta/use-session-beta', () => ({
  useSessionBeta: () => mocks.noBeta,
  useSessionVideoActions: () => mocks.noActions,
  stillsByTick: () => new Map(),
}));
vi.mock('../../../hooks/use-display-grade', () => ({ useBoardseshGradesActive: () => false }));
// The workout data has its own tests (use-session-workout-view, the view model).
vi.mock('../workout/use-session-workout-view', () => ({ useSessionWorkoutView: () => undefined }));
vi.mock('../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: { id: 'user-1' } }),
}));
vi.mock('../../../lib/graphql/hooks/use-session-page', () => ({
  useSessionPage: () => ({ data: mocks.session, isPending: mocks.isPending }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ floatingControlBottom: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: { 3: 12, 6: 24, 8: 32 } }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));

import SessionDetailScreen from '../SessionDetailScreen';

beforeEach(() => {
  mocks.open.mockReset();
  mocks.options = undefined;
  mocks.rowProps = [];
  mocks.routeId = 'session-1';
  mocks.lead = undefined;
  mocks.editSheetRendered = false;
  mocks.setOptions.mockReset();
  mocks.isPending = false;
  mocks.session = {
    sessionId: 'session-1',
    sessionType: 'party',
    ownerUserId: 'user-1',
    sessionName: 'Tuesday',
    lastTickAt: '2026-10-01T10:00:00.000Z',
    participants: [{ userId: 'user-1' }],
    boardTypes: ['kilter'],
    gradeDistribution: [],
    ticks: [
      { uuid: 'tick-1', climbUuid: 'climb-1' },
      { uuid: 'tick-2', climbUuid: 'climb-2' },
    ].map((log) => ({
      ...log,
      userId: 'user-1',
      boardType: 'kilter',
      angle: 40,
      status: 'send',
      attemptCount: 1,
      climbedAt: '2026-10-01T10:00:00.000Z',
    })),
  };
});

describe('SessionDetailScreen climbs', () => {
  it('plays each climb once, in the order listed', () => {
    const ticks = mocks.session?.ticks as Record<string, unknown>[];
    const again = { ...ticks[0], uuid: 'tick-3', status: 'attempt' };
    mocks.session = { ...mocks.session, ticks: [again, ...ticks] };
    render(createElement(SessionDetailScreen));

    expect(mocks.options).toMatchObject({ sourceId: 'session:session-1', label: 'playView.track.sessionClimbs' });
    // Of two logs of one climb, the send is the one that plays.
    expect(mocks.options?.rows.map(({ uuid }) => uuid)).toEqual(['tick-1', 'tick-2']);
  });

  it("wires the hook's tap onto every row, and names nobody in a session of one", () => {
    render(createElement(SessionDetailScreen));

    expect(mocks.rowProps).toHaveLength(2);
    for (const props of mocks.rowProps) {
      expect(props.onOpenClimb).toBe(mocks.open);
      expect(props.participantById).toBeNull();
    }
  });
});

describe('SessionDetailScreen social and edit actions (#5290)', () => {
  it('offers edit, likes and comments on a real session the viewer owns', () => {
    render(createElement(SessionDetailScreen));

    expect(mocks.lead).toMatchObject({ onEdit: expect.any(Function), isDaily: false });
    expect(mocks.editSheetRendered).toBe(true);
  });

  it('hides edit, likes and comments on a daily group', () => {
    mocks.routeId = 'daily:user-1:2026-09-06';
    mocks.session = { ...mocks.session, sessionId: 'daily:user-1:2026-09-06', sessionType: 'daily_highlight' };
    render(createElement(SessionDetailScreen));

    expect(mocks.lead).toMatchObject({ onEdit: null, isDaily: true });
    expect(mocks.editSheetRendered).toBe(false);
  });
});

describe('SessionDetailScreen sharing', () => {
  it.each(['session-1', 'daily:user-1:2026-09-06', 'daily:board:board-1:tick-1'])(
    'shares the recap route for %s',
    (sessionId) => {
      mocks.routeId = sessionId;
      render(createElement(SessionDetailScreen));

      const options = mocks.setOptions.mock.lastCall?.[0] as { headerRight: () => ReactNode };
      const { getByRole } = render(options.headerRight());
      expect(getByRole('button', { name: 'detail.share' }).getAttribute('data-url')).toBe(
        `https://staging.boardsesh.com/session/${encodeURIComponent(sessionId)}`,
      );
      expect(getByRole('button', { name: 'detail.share' }).getAttribute('data-og')).toBe(
        sessionId.startsWith('daily:')
          ? null
          : `https://backend.staging.boardsesh.com/og/session?sessionId=${encodeURIComponent(sessionId)}`,
      );
    },
  );

  it.each([true, false])('clears sharing when the session is unavailable (loading: %s)', (isPending) => {
    mocks.session = null;
    mocks.isPending = isPending;
    render(createElement(SessionDetailScreen));

    expect(mocks.setOptions.mock.lastCall?.[0]).toMatchObject({ headerRight: undefined });
  });
});

describe('SessionDetailScreen title', () => {
  const options = () => mocks.setOptions.mock.lastCall?.[0] as Record<string, unknown>;

  // The list that the scroll edge belongs to is looked up when the option changes, so it has to change after the load.
  it('leaves the bar its title and its scroll edge until the page is there', () => {
    const { session } = mocks;
    Object.assign(mocks, { session: null, isPending: true });
    const { rerender } = render(createElement(SessionDetailScreen));
    expect(options()).toMatchObject({ headerTitle: undefined, scrollEdgeEffects: { top: 'automatic' } });

    Object.assign(mocks, { session, isPending: false });
    rerender(createElement(SessionDetailScreen, { key: 'loaded' }));
    expect(options()).toMatchObject({
      title: 'Tuesday',
      headerTitle: expect.any(Function),
      scrollEdgeEffects: { top: 'hidden' },
    });
  });
});
