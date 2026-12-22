// @vitest-environment jsdom
// The connected one-scroll Profile (#8682): what it asks the server for on open, and which page it
// shows for each answer. The view is a stand-in that records the body it was handed.
import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW } from '../../../dev/fixtures/profile-summary-facts';
import type { OfflineQueryInput } from '../../../hooks/use-offline-query-state';
import type { ProfileScreenBody } from '../ProfileScreenView';
import type { UseProfileScopeMenuInput } from '../use-profile-scope-menu';
import { graphqlOperationName } from '../../../lib/graphql/__tests__/operation-name';

const net = vi.hoisted(() => ({ offline: false }));
const flags = vi.hoisted(() => ({ logbookImport: true }));
const server = vi.hoisted(() => ({
  calls: [] as string[],
  failSummary: null as Error | null,
  imported: true,
  hold: null as Promise<void> | null,
}));
const screen = vi.hoisted(() => ({
  bodies: [] as unknown[],
  menu: null as unknown,
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  auroraAsked: 0,
  pushed: [] as unknown[],
  details: [] as unknown[],
  // The year card's own hook has its tests; here it only records where its actions go.
  yearRecap: {
    promo: null,
    importBoard: null,
    importCardStandsDown: false,
    onPlayYear: (year: number) => screen.pushed.push(`year:${year}`),
    onImport: () => screen.pushed.push('import'),
    onDismissPromo: () => {},
  },
}));

function summaryData(): ProfileSummaryData {
  const data = buildProfileSummary({
    facts: establishedFacts(),
    scope: { period: 'month' },
    timeZone: 'Australia/Sydney',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
  return { ...data, totals: { ...data.totals, hasImportedTicks: server.imported } } as ProfileSummaryData;
}

vi.mock('../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: unknown) => {
      const name = graphqlOperationName(document);
      server.calls.push(name);
      switch (name) {
        case 'GetProfileSummary':
          if (server.hold) {
            await server.hold;
          }
          if (server.failSummary) {
            throw server.failSummary;
          }
          return { profileSummary: summaryData() };
        case 'GetPublicProfile':
          return {
            publicProfile: {
              id: 'climber-1',
              displayName: 'Sam',
              avatarUrl: null,
              followerCount: 4,
              followingCount: 2,
              isFollowedByMe: false,
            },
          };
        case 'GetUserAscentsFeed':
          return { userAscentsFeed: { items: [], hasMore: false, totalCount: 0 } };
        case 'GetSessionGroupedFeed':
          return { sessionGroupedFeed: { sessions: [], hasMore: false, cursor: null } };
        case 'GetMyContributionStanding':
          return { myContributionStanding: null };
        default:
          throw new Error(`unexpected request ${name}`);
      }
    },
  }),
}));
vi.mock('../../../lib/aurora-credentials', () => ({
  getAuroraCredentials: async () => {
    screen.auroraAsked += 1;
    return { credentials: [] };
  },
}));
vi.mock('../../../hooks/use-offline-query-state', async (importActual) => {
  const actual = await importActual<typeof import('../../../hooks/use-offline-query-state')>();
  return {
    ...actual,
    useOfflineQueryState: (queries: OfflineQueryInput) =>
      actual.deriveOfflineQueryState([queries], {
        effectiveOffline: net.offline,
        reason: net.offline ? 'device_offline' : null,
      }),
  };
});
vi.mock('../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../lib/device-timezone', () => ({ getDeviceTimezone: () => 'Australia/Sydney' }));
vi.mock('../../../lib/clock', () => ({ nowMs: () => PROFILE_STORY_NOW }));
vi.mock('../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => {
    screen.tracked.push([name, properties]);
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (choices: { ios?: unknown; default?: unknown }) => choices.ios ?? choices.default },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles },
  // The detail screen's theme tokens read these at import.
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (colors: { dark: string }) => colors.dark,
  PixelRatio: { get: () => 3, getFontScale: () => 1, roundToNearestPixel: (value: number) => value },
  View: () => null,
  ScrollView: () => null,
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../hooks/use-hide-on-scroll', () => ({ useHideOnScroll: (handler: unknown) => handler }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: (href: unknown) => screen.pushed.push(href) }),
}));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => key === 'logbook-import-onboarding' && flags.logbookImport,
}));
vi.mock('../../../lib/moonboard-import/use-moonboard-import-status', () => ({
  useMoonBoardImportStatus: () => ({ data: { linked: false, import: null, importOpen: true } }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../lib/onboarding/onboarding-storage', () => ({
  hasSeenTip: async () => false,
  dismissLogbookImportCard: async () => undefined,
}));
vi.mock('../../you/ProfileBetaShelf', () => ({ ProfileBetaShelf: () => null }));
vi.mock('../../you/ProfilePlaylistsShelf', () => ({ ProfilePlaylistsShelf: () => null }));
vi.mock('../benchmarks/ProfileBenchmarksShelf', () => ({ ProfileBenchmarksShelf: () => null }));
vi.mock('../points/ProfilePointsShelf', () => ({ ProfilePointsShelf: () => null }));
vi.mock('../points/PublicProfilePoints', () => ({ PublicProfilePoints: () => null }));
vi.mock('../../../lib/graphql/hooks/use-privacy', () => ({ usePrivacySettings: () => ({ data: undefined }) }));
vi.mock('../../you/PublicProfileHeaderBlock', () => ({ FollowButton: () => null }));
vi.mock('../ProfileCreatedClimbsRow', () => ({ ProfileCreatedClimbsRow: () => null }));
vi.mock('../ProfileSectionsSheet', () => ({ ProfileSectionsSheet: () => null }));
vi.mock('../use-profile-scope-menu', () => ({
  useProfileScopeMenu: (input: unknown) => {
    screen.menu = input;
    return { label: 'scope', accessibilityLabel: 'scope', actions: [], onSelectIndex: () => {} };
  },
}));
vi.mock('../detail/ProfileDetailView', () => ({
  ProfileDetailView: (props: unknown) => {
    screen.details.push(props);
    return null;
  },
}));
vi.mock('../detail/ProfileDetailSkeleton', () => ({ ProfileDetailSkeleton: () => null }));
vi.mock('../../OfflineStateView', () => ({ OfflineStateView: () => null }));
vi.mock('../use-year-recap-entries', () => ({ useYearRecapEntries: () => screen.yearRecap }));
vi.mock('../ProfileScreenView', () => ({
  ProfileScreenView: ({ body }: { body: unknown }) => {
    screen.bodies.push(body);
    return null;
  },
}));

import { onlineManager } from '@tanstack/react-query';
import { profileSectionsStore } from '../../../lib/profile-sections';
import {
  DEFAULT_PROFILE_SCOPE,
  profileScopeKey,
  resetProfileScopes,
  setProfileScope,
  type ProfileScopeRequest,
} from '../../../lib/profile-scope-store';
import { clearProfileSummaryCache } from '../../../lib/profile-summary/cache';
import {
  parseProfileDetailKind,
  parseProfileDetailScope,
  type ProfileDetailRouteParams,
} from '../../../lib/profile-summary/detail-route';
import { ProfileDetailScreen } from '../detail/ProfileDetailScreen';
import { ProfileScreen, type ProfileScreenHandle } from '../ProfileScreen';

const lastBody = () => screen.bodies.at(-1) as ProfileScreenBody;
const readyContent = () => {
  const body = lastBody();
  if (body.kind !== 'ready') {
    throw new Error(`expected a ready page, got ${body.kind}`);
  }
  return body.content;
};
const menuInput = () => screen.menu as UseProfileScopeMenuInput;
const queryWrapper = (client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) =>
  function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

function renderScreen(
  mode: 'self' | 'other' = 'self',
  client = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst' } } }),
) {
  const wrapper = queryWrapper(client);
  return { ...render(<ProfileScreen userId="climber-1" mode={mode} topInset={0} />, { wrapper }), wrapper };
}

beforeEach(() => {
  net.offline = false;
  server.calls = [];
  server.failSummary = null;
  server.imported = true;
  server.hold = null;
  screen.bodies = [];
  screen.menu = null;
  screen.tracked = [];
  screen.auroraAsked = 0;
  screen.pushed = [];
  screen.details = [];
  onlineManager.setOnline(true);
  resetProfileScopes();
  clearProfileSummaryCache();
  profileSectionsStore.restoreDefaults();
  flags.logbookImport = true;
});

afterEach(() => {
  cleanup();
  clearProfileSummaryCache();
});

describe('ProfileScreen', () => {
  it('asks for the summary, the follow counts, your points and one page of each feed on open, and nothing else', async () => {
    renderScreen();
    expect(lastBody().kind).toBe('loading');

    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    await waitFor(() => expect(server.calls).toHaveLength(5));

    expect([...server.calls].sort()).toEqual([
      'GetMyContributionStanding',
      'GetProfileSummary',
      'GetPublicProfile',
      'GetSessionGroupedFeed',
      'GetUserAscentsFeed',
    ]);
    expect(screen.auroraAsked).toBe(0);
  });

  it("opens the recap story from your own profile, and offers no recap on anyone else's", async () => {
    renderScreen();
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    act(() => readyContent().actions.onPlayRecap?.({ kind: 'month', month: '2026-12' }));
    act(() => readyContent().actions.onPlayRecap?.({ kind: 'year', year: 2026, soFar: false }));
    act(() => readyContent().actions.onPlayRecap?.({ kind: 'yearImport', year: 2026, boardType: 'kilter' }));
    expect(screen.pushed).toEqual(['/profile-recap', 'year:2026', 'import']);

    cleanup();
    renderScreen('other');
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    expect(readyContent().actions.onPlayRecap).toBeUndefined();
  });

  // What the old tabbed profile offered on someone else's page keeps a way in from the new one.
  it("opens someone else's followers, following and every session, and offers the climbs they set", async () => {
    renderScreen('other');
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    const { actions, createdClimbs } = readyContent();
    actions.onSocialPress('followers');
    actions.onSocialPress('following');
    actions.onSeeAllSessions?.();
    expect(screen.pushed).toEqual([
      { pathname: '/users/connections', params: { userId: 'climber-1', mode: 'followers' } },
      { pathname: '/users/connections', params: { userId: 'climber-1', mode: 'following' } },
      { pathname: '/users/[userId]/sessions', params: { userId: 'climber-1' } },
    ]);
    expect(createdClimbs).toBeTruthy();
  });

  it('opens your own sessions the same way, and has no created-climbs link on your own page', async () => {
    renderScreen();
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    const { actions, createdClimbs } = readyContent();
    actions.onSeeAllSessions?.();
    expect(screen.pushed).toEqual([{ pathname: '/users/[userId]/sessions', params: { userId: 'climber-1' } }]);
    expect(createdClimbs).toBeUndefined();
  });

  it('asks nothing for hidden Logbook, Sessions and Points cards', async () => {
    profileSectionsStore.setVisible('logbook', false);
    profileSectionsStore.setVisible('sessions', false);
    profileSectionsStore.setVisible('points', false);
    renderScreen();

    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    expect([...server.calls].sort()).toEqual(['GetProfileSummary', 'GetPublicProfile']);
  });

  it("does not read your points standing, or hand over your Points shelf, on someone else's profile", async () => {
    renderScreen('other');
    await waitFor(() => expect(readyContent().shelves?.points).toBeUndefined());
    await waitFor(() => expect(server.calls).toHaveLength(4));
    expect(server.calls).not.toContain('GetMyContributionStanding');
  });

  it.each<[string, ProfileScopeRequest]>([
    ['this month', DEFAULT_PROFILE_SCOPE],
    ['a past month on one layout', { period: 'month', month: '2026-10', year: null, boardType: 'kilter', layoutId: 1 }],
    ['a year on one board', { period: 'year', month: null, year: 2025, boardType: 'tension', layoutId: null }],
    ['all time', { period: 'allTime', month: null, year: null, boardType: null, layoutId: null }],
  ])("opens each detail screen on %s from the Profile's own cache entry, with no request", async (_name, scope) => {
    setProfileScope(profileScopeKey('self', 'climber-1'), scope);
    // The app's query defaults: an answer stays fresh for five minutes.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst', staleTime: 5 * 60 * 1000 } },
    });
    const { wrapper } = renderScreen('self', client);
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    const summaryRequests = () => server.calls.filter((call) => call === 'GetProfileSummary').length;
    expect(summaryRequests()).toBe(1);

    const { actions } = readyContent();
    for (const open of [
      actions.onSeeAllGrades,
      actions.onSeeAllDays,
      actions.onSeeAllMonths,
      actions.onSeeAllTopSends,
    ]) {
      open?.();
    }
    const hrefs = screen.pushed as Array<{ pathname: string; params: ProfileDetailRouteParams }>;
    expect(hrefs.map((href) => href.params.kind)).toEqual(['grades', 'climbing-days', 'months', 'top-sends']);

    // The pushed screen reads its scope back from the route's string params.
    for (const { params } of hrefs) {
      const kind = parseProfileDetailKind(params.kind);
      const parsed = parseProfileDetailScope(params);
      expect(parsed).toEqual(scope);
      if (kind && kind !== 'benchmarks') {
        render(<ProfileDetailScreen kind={kind} userId="climber-1" mode="self" scope={parsed} />, { wrapper });
      }
    }
    await waitFor(() => expect(screen.details).toHaveLength(4));
    expect(summaryRequests()).toBe(1);
  });

  it('opens the Logbook screen on the scope on screen from the card and the bar button, counting nothing itself', async () => {
    const handle = createRef<ProfileScreenHandle>();
    const wrapper = queryWrapper();
    render(<ProfileScreen ref={handle} userId="climber-1" mode="self" topInset={0} />, { wrapper });
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    readyContent().actions.onSeeAllLogbook?.();
    act(() => handle.current?.openLogbook('profile_bar'));
    // This month on the Profile is the rolling "This month" on the logbook.
    expect(screen.pushed).toEqual([
      { pathname: '/users/[userId]/logbook', params: { userId: 'climber-1', source: 'profile_card', period: 'month' } },
      { pathname: '/users/[userId]/logbook', params: { userId: 'climber-1', source: 'profile_bar', period: 'month' } },
    ]);
    // The Logbook screen sends `Logbook Opened` once it opens, so the Profile sends none.
    expect(screen.tracked.filter(([name]) => name === 'Logbook Opened')).toEqual([]);
  });

  it("opens someone else's logbook from their card, and names them in the hero", async () => {
    renderScreen('other');
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    await waitFor(() => expect(readyContent().identity?.name).toBe('Sam'));
    readyContent().actions.onSeeAllLogbook?.();
    expect(screen.pushed).toEqual([
      { pathname: '/users/[userId]/logbook', params: { userId: 'climber-1', source: 'profile_card', period: 'month' } },
    ]);
  });

  it('keeps the name off your own tab, and puts it on your own profile opened from a feed', async () => {
    const { unmount } = renderScreen('self');
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    expect(readyContent().identity).toBeUndefined();
    unmount();
    const wrapper = queryWrapper();
    render(<ProfileScreen userId="climber-1" mode="self" identityInHero currentUserId="climber-1" topInset={0} />, {
      wrapper,
    });
    await waitFor(() => expect(readyContent().identity?.name).toBe('Sam'));
    // Your own profile has no Follow.
    expect(readyContent().identity?.action).toBeUndefined();
  });

  it('asks for linked board accounts only when nothing was imported', async () => {
    server.imported = false;
    renderScreen();

    await waitFor(() => expect(screen.auroraAsked).toBe(1));
    await waitFor(() => expect(screen.tracked).toContainEqual(['Import Hint', { action: 'shown' }]));
    expect(readyContent().importHint).toMatchObject({ boardType: 'kilter' });
  });

  it('shows no import card, and asks for no linked accounts, with Bring your logbook off', async () => {
    server.imported = false;
    flags.logbookImport = false;
    renderScreen();

    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    await waitFor(() => expect(server.calls).toHaveLength(5));
    expect(readyContent().importHint).toBeNull();
    expect(screen.auroraAsked).toBe(0);
    expect(screen.tracked.filter(([name]) => name === 'Import Hint')).toEqual([]);
  });

  it('shows no import card and sends no Import Hint while the thin year card offers the import', async () => {
    screen.yearRecap.importCardStandsDown = true;
    try {
      server.imported = false;
      renderScreen();
      await waitFor(() => expect(screen.auroraAsked).toBe(1));
      await waitFor(() => expect(lastBody().kind).toBe('ready'));
      expect(readyContent().importHint).toBeNull();
      expect(screen.tracked.filter(([name]) => name === 'Import Hint')).toEqual([]);
    } finally {
      screen.yearRecap.importCardStandsDown = false;
    }
  });

  it('offers the logbook import once: the import card stands the thin year link down', async () => {
    const yearRecap = screen.yearRecap as { importBoard: string | null };
    yearRecap.importBoard = 'kilter';
    try {
      server.imported = false;
      renderScreen();
      await waitFor(() => expect(readyContent().importHint).toMatchObject({ boardType: 'kilter' }));
      expect(readyContent().recapImportBoard).toBeNull();

      cleanup();
      flags.logbookImport = false;
      renderScreen();
      await waitFor(() => expect(lastBody().kind).toBe('ready'));
      expect(readyContent().importHint).toBeNull();
      expect(readyContent().recapImportBoard).toBe('kilter');
    } finally {
      yearRecap.importBoard = null;
    }
  });

  it('fades the scope before while the picked one loads, and only that scope', async () => {
    renderScreen();
    await waitFor(() => expect(lastBody().kind).toBe('ready'));
    expect(readyContent().stale).toBe(false);

    let release: () => void = () => undefined;
    server.hold = new Promise<void>((resolve) => (release = resolve));
    act(() => menuInput().onSelect({ period: 'year', month: null, year: 2025, boardType: null, layoutId: null }));

    // December's numbers are still drawn, faded, under a capsule that already says 2025.
    await waitFor(() => expect(readyContent().stale).toBe(true));
    expect(readyContent().summary.scope.period).toBe('month');
    expect(menuInput().selection).toMatchObject({ period: 'year', year: 2025 });

    await act(async () => release());
    await waitFor(() => expect(readyContent().stale).toBe(false));
  });

  it('shows the retry placard, with no capsule, when the first open fails', async () => {
    server.failSummary = new Error('GraphQL Error: bad input');
    renderScreen();

    await waitFor(() => expect(lastBody().kind).toBe('blocked'));
    expect(lastBody()).toMatchObject({ kind: 'blocked', reason: 'error', scopeMenu: null });
  });

  it('keeps the capsule over the placard for a scope with no answer offline, and reports the pick once', async () => {
    renderScreen();
    await waitFor(() => expect(lastBody().kind).toBe('ready'));

    net.offline = true;
    server.failSummary = new TypeError('Network request failed');
    const year = { period: 'year', month: null, year: 2025, boardType: null, layoutId: null } as const;
    act(() => menuInput().onSelect(year));
    act(() => menuInput().onSelect(year));

    await waitFor(() => expect(lastBody().kind).toBe('blocked'));
    expect(lastBody()).toMatchObject({ kind: 'blocked', reason: 'offline', effectiveOffline: true });
    expect((lastBody() as Extract<ProfileScreenBody, { kind: 'blocked' }>).scopeMenu).not.toBeNull();
    // The capsule names what was asked for, not the month still in memory.
    expect(menuInput().selection).toMatchObject({ period: 'year', year: 2025 });
    expect(screen.tracked.filter(([name]) => name === 'Profile Scope Changed')).toEqual([
      ['Profile Scope Changed', { period: 'year', board_filter: false, own: true }],
    ]);
  });
});
