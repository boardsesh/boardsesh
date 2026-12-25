// @vitest-environment jsdom
// The "Your points" container (#8409) over a real QueryClient: which body it
// hands the view when a read fails over loaded data, fails with nothing loaded,
// or nobody is signed in.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ContributionsScreenViewProps } from '../ContributionsScreenView';

const request = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  isAuthenticated: true,
  view: null as ContributionsScreenViewProps | null,
  router: { push: vi.fn() },
  t: (key: string) => key,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: state.t, i18n: { language: 'en-US' } }),
}));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
// Retries wait seconds between tries; the failures here should land at once.
vi.mock('../../../lib/graphql/query-retry', () => ({ shouldRetryQuery: () => false }));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivity: () => ({ effectiveOffline: false, reason: null }),
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated, isLoading: false }),
}));
vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: (enabled: boolean) => ({ userId: enabled ? 'user-1' : undefined, isLoading: false }),
}));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
// The real tokens pull react-native's colours in; the screen only reads one spacing step.
vi.mock('../../../theme/tokens', () => ({ spacing: { 4: 16 } }));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../lib/open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer: vi.fn() }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => state.router }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer: vi.fn() }) }));
vi.mock('../ContributionsScreenView', () => ({
  ContributionsScreenView: (props: ContributionsScreenViewProps) => {
    state.view = props;
    return null;
  },
}));

import { STORY_EMPTY_STANDING, STORY_POPULATED_GROUPS, STORY_STANDING } from '../../../dev/fixtures/contributions';
import ContributionsScreen from '../ContributionsScreen';
import { contributionQueryKeys } from '../use-contribution-points';

type Replies = { standing: () => unknown; history: () => unknown };
let replies: Replies;
let queryClient: QueryClient;

function respond({ standing = STORY_STANDING, groups = STORY_POPULATED_GROUPS } = {}): Replies {
  return {
    standing: () => ({ myContributionStanding: standing }),
    history: () => ({ myContributionHistory: { groups, cursor: null, hasMore: false } }),
  };
}

function fail(): never {
  throw new Error('Unexpected reply');
}

function renderScreen() {
  render(createElement(QueryClientProvider, { client: queryClient }, createElement(ContributionsScreen) as ReactNode));
}

function body() {
  return state.view?.body;
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  replies = respond();
  // The history read passes variables; the standing read passes none.
  request.mockImplementation(async (_document: unknown, variables?: unknown) =>
    variables === undefined ? replies.standing() : replies.history(),
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  request.mockReset();
  state.view = null;
  state.isAuthenticated = true;
});

describe('ContributionsScreen', () => {
  it('keeps the loaded header and history when a refresh of the standing fails', async () => {
    renderScreen();
    await waitFor(() => expect(body()?.kind).toBe('history'));
    replies = { ...replies, standing: fail };
    act(() => state.view?.onRefresh?.());
    await waitFor(() =>
      expect(queryClient.getQueryState(contributionQueryKeys.standing('user-1'))?.status).toBe('error'),
    );
    const shown = body();
    expect(shown?.kind).toBe('history');
    if (shown?.kind === 'history') {
      expect(shown.header.title).toBe('standing.rung');
      expect(shown.rows.length).toBeGreaterThan(0);
    }
  });

  it('keeps the empty state when a refresh of an empty history fails', async () => {
    replies = respond({ standing: STORY_EMPTY_STANDING, groups: [] });
    renderScreen();
    await waitFor(() => expect(body()?.kind).toBe('empty'));
    replies = { ...replies, history: fail };
    act(() => state.view?.onRefresh?.());
    await waitFor(() =>
      expect(queryClient.getQueryState(contributionQueryKeys.history('user-1'))?.status).toBe('error'),
    );
    expect(body()?.kind).toBe('empty');
  });

  it('shows the placard when the first read fails with nothing loaded', async () => {
    replies = { ...replies, standing: fail };
    renderScreen();
    await waitFor(() => expect(body()).toEqual({ kind: 'blocked', reason: 'error' }));
  });

  it('asks a signed-out climber to sign in and reads nothing', async () => {
    state.isAuthenticated = false;
    renderScreen();
    expect(body()).toEqual({ kind: 'signedOut' });
    act(() => state.view?.onSignIn());
    expect(state.router.push).toHaveBeenCalledWith('/auth/login');
    expect(request).not.toHaveBeenCalled();
  });
});
