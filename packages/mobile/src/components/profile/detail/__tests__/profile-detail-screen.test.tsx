// @vitest-environment jsdom
// The connected detail screens (#8682): they read the Profile's own cache entry for the same scope, so
// opening one from the Profile sends nothing, and the See all that opens it sends one event.
import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW } from '../../../../dev/fixtures/profile-summary-facts';
import type { OfflineQueryInput } from '../../../../hooks/use-offline-query-state';
import type { ProfileDetailViewProps } from '../ProfileDetailView';

const net = vi.hoisted(() => ({ offline: false }));
const server = vi.hoisted(() => ({ calls: [] as string[], failSummary: null as Error | null }));
const seen = vi.hoisted(() => ({
  views: [] as unknown[],
  tracked: [] as Array<[string, Record<string, unknown> | undefined]>,
  pushed: [] as unknown[],
}));

function operationName(document: unknown): string {
  if (typeof document === 'string') {
    return /(?:query|mutation)\s+(\w+)/.exec(document)?.[1] ?? 'unknown';
  }
  const definitions = (document as { definitions?: Array<{ name?: { value: string } }> }).definitions;
  return definitions?.[0]?.name?.value ?? 'unknown';
}

function summaryData(): ProfileSummaryData {
  const data = buildProfileSummary({
    facts: establishedFacts(),
    scope: { period: 'month' },
    timeZone: 'UTC',
    now: PROFILE_STORY_NOW,
    perspective: 'self',
  });
  return { ...data, totals: { ...data.totals, hasImportedTicks: true } } as ProfileSummaryData;
}

vi.mock('../../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: unknown) => {
      const name = operationName(document);
      server.calls.push(name);
      if (name === 'GetProfileSummary') {
        if (server.failSummary) {
          throw server.failSummary;
        }
        return { profileSummary: summaryData() };
      }
      return { publicProfile: { id: 'climber-2', displayName: 'Priya', avatarUrl: null } };
    },
  }),
}));
vi.mock('../../../../hooks/use-offline-query-state', async (importActual) => {
  const actual = await importActual<typeof import('../../../../hooks/use-offline-query-state')>();
  return {
    ...actual,
    useOfflineQueryState: (queries: OfflineQueryInput) =>
      actual.deriveOfflineQueryState([queries], {
        effectiveOffline: net.offline,
        reason: net.offline ? 'device_offline' : null,
      }),
  };
});
vi.mock('../../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../../lib/device-timezone', () => ({ getDeviceTimezone: () => 'UTC' }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => PROFILE_STORY_NOW }));
vi.mock('../../../../lib/analytics', () => ({
  track: (name: string, properties?: Record<string, unknown>) => {
    seen.tracked.push([name, properties]);
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (choices: { ios?: unknown }) => choices.ios },
  StyleSheet: { create: (styles: unknown) => styles },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (colors: { dark: string }) => colors.dark,
  PixelRatio: { get: () => 3, getFontScale: () => 1, roundToNearestPixel: (value: number) => value },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 12 }),
}));
vi.mock('../../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: (href: unknown) => seen.pushed.push(href) }),
}));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../OfflineStateView', () => ({
  OfflineStateView: ({ reason }: { reason: string }) => createElement('p', { 'data-testid': 'placard' }, reason),
}));
vi.mock('../ProfileDetailSkeleton', () => ({
  ProfileDetailSkeleton: () => createElement('p', { 'data-testid': 'skeleton' }),
}));
vi.mock('../ProfileDetailView', () => ({
  ProfileDetailView: (props: unknown) => {
    seen.views.push(props);
    return createElement('p', { 'data-testid': 'view' });
  },
}));

import { clearProfileSummaryCache } from '../../../../lib/profile-summary/cache';
import { profileSummaryQueryKey } from '../../../../lib/profile-summary/use-profile-summary';
import { DEFAULT_PROFILE_SCOPE, type ProfileScopeRequest } from '../../../../lib/profile-scope-store';
import { useOpenProfileDetail } from '../../use-open-profile-detail';
import { ProfileDetailScreen } from '../ProfileDetailScreen';

// The app's query defaults: an answer stays fresh for five minutes.
const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst', staleTime: 5 * 60 * 1000 } },
  });
const withClient =
  (client: QueryClient) =>
  ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
const lastView = () => seen.views.at(-1) as ProfileDetailViewProps;

const YEAR: ProfileScopeRequest = { period: 'year', month: null, year: 2026, boardType: 'kilter', layoutId: null };

beforeEach(() => {
  net.offline = false;
  server.calls = [];
  server.failSummary = null;
  seen.views = [];
  seen.tracked = [];
  seen.pushed = [];
  clearProfileSummaryCache();
});
afterEach(() => {
  cleanup();
  clearProfileSummaryCache();
});

describe('ProfileDetailScreen', () => {
  it('sends no request when the Profile already holds this scope', async () => {
    const client = newClient();
    client.setQueryData(profileSummaryQueryKey('climber-1', YEAR, 'UTC'), summaryData());
    render(<ProfileDetailScreen kind="grades" userId="climber-1" mode="self" scope={YEAR} />, {
      wrapper: withClient(client),
    });

    await waitFor(() => expect(seen.views).not.toHaveLength(0));
    expect(lastView()).toMatchObject({ kind: 'grades', perspective: 'self', today: '2026-12-13' });
    expect(server.calls.filter((call) => call === 'GetProfileSummary')).toEqual([]);
  });

  it('asks once for a scope nothing holds, showing the skeleton first', async () => {
    const { getByTestId } = render(
      <ProfileDetailScreen kind="months" userId="climber-1" mode="self" scope={DEFAULT_PROFILE_SCOPE} />,
      { wrapper: withClient(newClient()) },
    );
    expect(getByTestId('skeleton')).toBeTruthy();
    await waitFor(() => expect(getByTestId('view')).toBeTruthy());
    expect(server.calls.filter((call) => call === 'GetProfileSummary')).toHaveLength(1);
    // A month row opens the Logbook screen on that month; the screen, not the row, counts the visit.
    lastView().onOpenMonth?.('2026-11');
    // This month stays the rolling "This month" on the logbook.
    lastView().onOpenMonth?.('2026-12');
    expect(seen.pushed).toEqual([
      {
        pathname: '/users/[userId]/logbook',
        params: { userId: 'climber-1', source: 'profile_card', period: 'month', month: '2026-11' },
      },
      { pathname: '/users/[userId]/logbook', params: { userId: 'climber-1', source: 'profile_card', period: 'month' } },
    ]);
    expect(seen.tracked).toEqual([]);
  });

  it('names the other climber, whose months open their logbook', async () => {
    const { getByTestId } = render(
      <ProfileDetailScreen kind="grades" userId="climber-2" mode="other" scope={DEFAULT_PROFILE_SCOPE} />,
      { wrapper: withClient(newClient()) },
    );
    await waitFor(() => expect(getByTestId('view')).toBeTruthy());
    await waitFor(() => expect(lastView().name).toBe('Priya'));
    expect(lastView()).toMatchObject({ perspective: 'other' });
    lastView().onOpenMonth?.('2026-11');
    expect(seen.pushed).toEqual([
      {
        pathname: '/users/[userId]/logbook',
        params: { userId: 'climber-2', source: 'profile_card', period: 'month', month: '2026-11' },
      },
    ]);
  });

  it('shows the placard under the header, with the reason, when the scope cannot load offline', async () => {
    net.offline = true;
    server.failSummary = new TypeError('Network request failed');
    const { getByTestId } = render(
      <ProfileDetailScreen kind="climbing-days" userId="climber-1" mode="self" scope={DEFAULT_PROFILE_SCOPE} />,
      { wrapper: withClient(newClient()) },
    );
    await waitFor(() => expect(getByTestId('placard').textContent).toBe('offline'));
  });

  it('shows the retry placard when the request fails', async () => {
    server.failSummary = new Error('GraphQL Error: bad input');
    const { getByTestId } = render(
      <ProfileDetailScreen kind="top-sends" userId="climber-1" mode="self" scope={DEFAULT_PROFILE_SCOPE} />,
      { wrapper: withClient(newClient()) },
    );
    await waitFor(() => expect(getByTestId('placard').textContent).toBe('error'));
  });
});

describe('useOpenProfileDetail', () => {
  it('pushes the screen with the current scope and reports one event, own and other', () => {
    const own = renderHook(() => useOpenProfileDetail({ userId: 'climber-1', scope: YEAR, mode: 'self' }));
    own.result.current('grades');
    const other = renderHook(() => useOpenProfileDetail({ userId: 'climber-2', scope: YEAR, mode: 'other' }));
    other.result.current('climbing-days');

    expect(seen.pushed).toEqual([
      {
        pathname: '/users/[userId]/summary/[kind]',
        params: { userId: 'climber-1', kind: 'grades', period: 'year', year: '2026', boardType: 'kilter' },
      },
      {
        pathname: '/users/[userId]/summary/[kind]',
        params: { userId: 'climber-2', kind: 'climbing-days', period: 'year', year: '2026', boardType: 'kilter' },
      },
    ]);
    expect(seen.tracked).toEqual([
      ['Profile Section Tapped', { section: 'grades', own: true }],
      ['Profile Section Tapped', { section: 'climbingDays', own: false }],
    ]);
  });

  it('does nothing before the account resolves', () => {
    const { result } = renderHook(() =>
      useOpenProfileDetail({ userId: undefined, scope: DEFAULT_PROFILE_SCOPE, mode: 'self' }),
    );
    result.current('months');
    expect(seen.pushed).toEqual([]);
    expect(seen.tracked).toEqual([]);
  });
});
