// @vitest-environment jsdom
// The detail route (#8682) decides whose numbers these are, and whether they may be shown, before it
// asks for any: another climber's follow their profile's privacy, a restoring session waits, and with
// the `profile-summary` flag off a link replaces itself with the climber's profile.
import type { ProfileSummaryData } from '@boardsesh/graphql/operations';
import { buildProfileSummary } from '@boardsesh/profile-stats';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { establishedFacts, PROFILE_STORY_NOW } from '../../../../dev/fixtures/profile-summary-facts';
import type { ProfileDetailViewProps } from '../ProfileDetailView';

type Climber = { id: string; displayName: string; avatarUrl: null } | null;

const state = vi.hoisted(() => ({
  params: {} as Record<string, string | string[]>,
  flagOn: true,
  flagsResolved: true,
  auth: { isAuthenticated: true, isLoading: false },
  viewer: 'me' as string | undefined,
  climber: null as Climber,
  canViewActivity: true,
}));
const seen = vi.hoisted(() => ({
  calls: [] as string[],
  views: [] as unknown[],
  replaced: [] as unknown[],
  titles: [] as unknown[],
  benchmarks: [] as unknown[],
}));

function operationName(document: unknown): string {
  if (typeof document === 'string') {
    return /(?:query|mutation)\s+(\w+)/.exec(document)?.[1] ?? 'unknown';
  }
  const definitions = (document as { definitions?: Array<{ name?: { value: string } }> }).definitions;
  return definitions?.[0]?.name?.value ?? 'unknown';
}

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => state.params,
  useNavigation: () => ({ setOptions: (options: { title?: string }) => seen.titles.push(options.title) }),
}));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({
  useScopedRouter: () => ({ push: vi.fn(), replace: (href: unknown) => seen.replaced.push(href) }),
}));
vi.mock('../../../../providers/feature-flags-provider', () => ({
  useProfileSummaryEnabled: () => state.flagOn,
  useFeatureFlagsResolved: () => state.flagsResolved,
  // A fresh answer: the Profile follows the flag, with nothing kept standing in.
  useFeatureFlagsFresh: () => state.flagsResolved,
}));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => state.auth }));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: state.viewer ? { id: state.viewer } : undefined }),
}));
vi.mock('../../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: undefined, isLoading: false }),
}));
vi.mock('../../../../lib/graphql/hooks/use-privacy', () => ({
  useProfilePrivacy: () => ({
    data: { isPrivate: !state.canViewActivity, canViewActivity: state.canViewActivity },
    isLoading: false,
    refetch: vi.fn(),
  }),
}));
vi.mock('../../../../lib/graphql/client', () => ({
  getHttpClient: () => ({
    request: async (document: unknown) => {
      const name = operationName(document);
      seen.calls.push(name);
      if (name === 'GetProfileSummary') {
        const data = buildProfileSummary({
          facts: establishedFacts(),
          scope: { period: 'month' },
          timeZone: 'UTC',
          now: PROFILE_STORY_NOW,
          perspective: 'other',
        });
        return { profileSummary: data as unknown as ProfileSummaryData };
      }
      return { publicProfile: state.climber };
    },
  }),
}));
vi.mock('../../../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../../../lib/device-timezone', () => ({ getDeviceTimezone: () => 'UTC' }));
vi.mock('../../../../lib/clock', () => ({ nowMs: () => PROFILE_STORY_NOW }));
vi.mock('../../../../lib/analytics', () => ({ track: vi.fn() }));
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
vi.mock('../../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: { background: '#000' } }),
}));
vi.mock('../../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../../../ReadableColumn', () => ({
  ReadableColumn: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../EmptyState', () => ({
  EmptyState: ({ title }: { title: string }) => createElement('p', { 'data-testid': 'placard' }, title),
}));
vi.mock('../../../ActivityIndicator', () => ({ ActivityIndicator: () => createElement('p', null, 'spinner') }));
vi.mock('../../../../lib/user-blocks/use-blocked-users', () => ({ useIsBlocked: () => false }));
vi.mock('../../../user-blocks/BlockedProfile', () => ({ BlockedProfile: () => createElement('p', null, 'blocked') }));
vi.mock('../../../Button', () => ({ Button: () => null }));
vi.mock('../../../OfflineState', () => ({ OfflineState: () => createElement('p', null, 'offline') }));
vi.mock('../../../OfflineStateView', () => ({ OfflineStateView: () => createElement('p', null, 'offline') }));
vi.mock('../ProfileDetailSkeleton', () => ({
  ProfileDetailSkeleton: () => createElement('p', { 'data-testid': 'skeleton' }),
}));
vi.mock('../ProfileDetailView', () => ({
  ProfileDetailView: (props: unknown) => {
    seen.views.push(props);
    return createElement('p', { 'data-testid': 'view' });
  },
}));

vi.mock('../BenchmarksDetailScreen', () => ({
  BenchmarksDetailScreen: (props: unknown) => {
    seen.benchmarks.push(props);
    return createElement('p', { 'data-testid': 'benchmarks' });
  },
}));

import { ProfileDetailRoute } from '../ProfileDetailRoute';

function renderRoute() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst' } } });
  return render(<ProfileDetailRoute />, {
    wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
  });
}
const summaryRequests = () => seen.calls.filter((call) => call === 'GetProfileSummary').length;
const lastView = () => seen.views.at(-1) as ProfileDetailViewProps;
// Long enough for any request the screen would make to have gone out.
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  state.params = { userId: 'climber-2', kind: 'grades' };
  state.flagOn = true;
  state.flagsResolved = true;
  state.auth = { isAuthenticated: true, isLoading: false };
  state.viewer = 'me';
  state.climber = { id: 'climber-2', displayName: 'Priya', avatarUrl: null };
  state.canViewActivity = true;
  seen.calls = [];
  seen.views = [];
  seen.replaced = [];
  seen.titles = [];
  seen.benchmarks = [];
});
afterEach(cleanup);

describe('ProfileDetailRoute', () => {
  it('opens your own numbers as yours, with no profile lookup', async () => {
    state.params = { userId: 'me', kind: 'months' };
    const { getByTestId } = renderRoute();
    await waitFor(() => expect(getByTestId('view')).toBeTruthy());
    expect(lastView()).toMatchObject({ kind: 'months', perspective: 'self' });
    expect(lastView().onOpenMonth).toBeTypeOf('function');
    expect(seen.calls).toEqual(['GetProfileSummary']);
    expect(seen.titles).toContain('mobile.profileSummary.months.title');
  });

  it("opens a visible climber's numbers in the third person, their months opening their logbook", async () => {
    const { getByTestId } = renderRoute();
    await waitFor(() => expect(getByTestId('view')).toBeTruthy());
    await waitFor(() => expect(lastView().name).toBe('Priya'));
    expect(lastView()).toMatchObject({ perspective: 'other' });
    expect(lastView().onOpenMonth).toBeTypeOf('function');
    expect(summaryRequests()).toBe(1);
  });

  it("shows a private climber's placard and never asks for their summary", async () => {
    state.canViewActivity = false;
    const { findByTestId } = renderRoute();
    expect((await findByTestId('placard')).textContent).toBe('privacy.privateAccount');
    await settle();
    expect(summaryRequests()).toBe(0);
    expect(seen.views).toEqual([]);
  });

  it('shows not found for a climber who does not exist, and asks for no summary', async () => {
    state.climber = null;
    const { findByTestId } = renderRoute();
    expect((await findByTestId('placard')).textContent).toBe('mobile.profile.notFoundTitle');
    await settle();
    expect(summaryRequests()).toBe(0);
  });

  it('waits for a restoring session before deciding whose numbers these are', async () => {
    state.params = { userId: 'me', kind: 'grades' };
    state.auth = { isAuthenticated: false, isLoading: true };
    state.viewer = undefined;
    const { getByTestId, rerender } = renderRoute();
    expect(getByTestId('skeleton')).toBeTruthy();
    await settle();
    expect(seen.calls).toEqual([]);

    state.auth = { isAuthenticated: true, isLoading: false };
    state.viewer = 'me';
    rerender(<ProfileDetailRoute />);
    await waitFor(() => expect(lastView()?.perspective).toBe('self'));
    // Never drawn as a stranger's first.
    expect(seen.views.every((view) => (view as ProfileDetailViewProps).perspective === 'self')).toBe(true);
  });

  it('replaces a link with the climber’s profile once the flags say the screens are off', async () => {
    state.flagOn = false;
    state.flagsResolved = false;
    const { getByTestId, rerender } = renderRoute();
    expect(getByTestId('skeleton')).toBeTruthy();
    expect(seen.replaced).toEqual([]);

    state.flagsResolved = true;
    rerender(<ProfileDetailRoute />);
    await waitFor(() =>
      expect(seen.replaced).toEqual([{ pathname: '/users/[userId]', params: { userId: 'climber-2' } }]),
    );
    await settle();
    expect(seen.calls).toEqual([]);
  });

  it("opens Benchmarks on the card's setup, titled with the board's word, and asks for no summary", async () => {
    state.params = {
      userId: 'climber-2',
      kind: 'benchmarks',
      period: 'month',
      month: '2026-11',
      setupBoardType: 'kilter',
      setupLayoutId: '1',
      setupAngle: '40',
    };
    const { findByTestId } = renderRoute();
    expect(await findByTestId('benchmarks')).toBeTruthy();
    expect(seen.benchmarks.at(-1)).toMatchObject({
      userId: 'climber-2',
      scope: { period: 'month', month: '2026-11', boardType: null },
      initialSetup: { boardType: 'kilter', layoutId: 1, angle: 40 },
    });
    expect(seen.titles).toContain('mobile.profileSummary.benchmarks.titleVerified');
    await settle();
    expect(summaryRequests()).toBe(0);
  });

  it("keeps a private climber's Benchmarks behind the placard", async () => {
    state.params = { userId: 'climber-2', kind: 'benchmarks' };
    state.canViewActivity = false;
    const { findByTestId } = renderRoute();
    expect((await findByTestId('placard')).textContent).toBe('privacy.privateAccount');
    expect(seen.benchmarks).toEqual([]);
    expect(seen.titles).toContain('mobile.profileSummary.benchmarks.titleBenchmark');
  });

  it('reads the first of a repeated param and shows the error placard for an unknown screen', async () => {
    state.params = { userId: ['me', 'climber-2'], kind: 'streaks' };
    const { findByTestId } = renderRoute();
    expect((await findByTestId('placard')).textContent).toBe('mobile.profile.errorTitle');
    await settle();
    expect(seen.calls).toEqual([]);
  });
});
