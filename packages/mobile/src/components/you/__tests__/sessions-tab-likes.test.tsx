// @vitest-environment jsdom
// A like on the You feed while the feed grows under it. The feed, the vote and
// the summaries are the real ones; the native list and the card's body are not.
vi.mock('../../session/workout/use-session-workout-view', () => ({ useSessionWorkoutHeadlines: () => new Map() }));
vi.mock('../../../lib/playlists/use-tick-list-activation', () => ({ useTickListActivation: () => vi.fn() }));
vi.mock('../../../hooks/use-native-root-header', () => ({ useNativeRootHeader: () => false }));
vi.mock('../../../hooks/use-end-reached-while-focused');
vi.mock('expo-router', () => ({ useRouter: () => ({}), useFocusEffect: () => {} }));
vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  RefreshControl: () => null,
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
}));
vi.mock('@shopify/flash-list', () => ({
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
  }: {
    data: unknown[];
    renderItem: (info: { item: unknown }) => ReactNode;
    keyExtractor: (row: unknown) => string;
  }) =>
    createElement(
      'div',
      null,
      data.map((item) => createElement('div', { key: keyExtractor(item) }, renderItem({ item }))),
    ),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../SessionsFeedHeader', () => ({ SessionsFeedHeader: () => null }));
vi.mock('../FeedSectionLabel', () => ({ FeedSectionLabel: () => null }));
vi.mock('../CommentSheet', () => ({ CommentSheet: () => null }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Card', () => ({ Card: () => null }));
vi.mock('../../EmptyState', () => ({ EmptyState: () => null }));
vi.mock('../../OfflineState', () => ({ OfflineState: () => null }));
vi.mock('../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../hooks/use-scroll-edge-backdrop', () => ({ ScrollEdgeListReset: () => null }));
vi.mock('../../../hooks/use-hide-on-scroll', () => ({ useHideOnScroll: () => undefined }));
vi.mock('../../../hooks/use-offline-query-state', () => ({ useOfflineQueryState: () => ({ isBlocked: false }) }));
vi.mock('../../../hooks/use-bottom-chrome-metrics', () => ({
  useBottomChromeMetrics: () => ({ scrollBottomPadding: 0 }),
}));
vi.mock('../../../theme/tokens', () => ({ spacing: {}, borderRadius: {} }));
vi.mock('../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {}, brandColors: {} }) }));
// The card hands its summary to the like button exactly like this.
vi.mock('../SessionFeedCard', async () => {
  const { useOptimisticVote } = await import('../use-optimistic-vote');
  return {
    SessionFeedCard: ({
      session,
      voteSummary,
    }: {
      session: { socialEntityId: string; upvotes: number };
      voteSummary?: { upvotes: number; userVote: number | null };
    }) => {
      const { voted, count, toggle } = useOptimisticVote(
        session.socialEntityId,
        voteSummary?.upvotes ?? session.upvotes,
        voteSummary?.userVote ?? null,
      );
      return createElement(
        'button',
        { type: 'button', onClick: toggle, 'aria-label': session.socialEntityId, 'aria-pressed': voted },
        count,
      );
    },
  };
});
const network = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: network.request }) }));
vi.mock('../../../lib/graphql/hooks/use-followed-authors', () => ({ useToggleAuthorFollow: () => ({}) }));
const feed = vi.hoisted(() => ({ current: { data: { pages: [] as unknown[] } } }));
vi.mock('../../../lib/graphql/hooks', async () => {
  const { useVote, useBulkVoteSummaries } = await import('../../../lib/graphql/hooks/use-social');
  return { useVote, useBulkVoteSummaries, useSessionGroupedFeed: () => feed.current };
});

import { createElement, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VOTE } from '@boardsesh/graphql/operations';
import { SessionsTab } from '../SessionsTab';

type Settle = { resolve: (response: unknown) => void; reject: (error: Error) => void };
/** Requests for vote summaries that have not been answered, oldest first. */
let asked: Settle[];
let client: QueryClient;

const session = (sessionId: string) => ({
  sessionId,
  socialEntityType: 'session',
  socialEntityId: sessionId,
  lastTickAt: '2026-06-04T09:00:00.000Z',
  upvotes: 2,
});
const feedOf = (...pages: string[][]) => ({
  data: { pages: pages.map((ids) => ({ sessionGroupedFeed: { sessions: ids.map(session) } })) },
});
const summary = (entityId: string, upvotes: number, userVote: number) => ({
  entityType: 'session',
  entityId,
  upvotes,
  downvotes: 0,
  voteScore: upvotes,
  userVote,
});
const tab = () => (
  <QueryClientProvider client={client}>
    <SessionsTab userId="me" />
  </QueryClientProvider>
);
const heart = () => {
  const button = screen.getByRole('button', { name: 's1' });
  return [button.getAttribute('aria-pressed'), button.textContent];
};
const tapHeart = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 's1' })));

beforeEach(() => {
  asked = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000 } } });
  network.request.mockReset();
  network.request.mockImplementation((document: unknown) =>
    document === VOTE
      ? Promise.resolve({ vote: summary('s1', 3, 1) })
      : new Promise((resolve, reject) => asked.push({ resolve, reject })),
  );
  feed.current = feedOf(['s1']);
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('a like on the You feed', () => {
  async function likeThenLoadAnotherPage() {
    const { rerender } = render(tab());
    await act(async () => asked[0].resolve({ bulkVoteSummaries: [summary('s1', 2, 0)] }));
    expect(heart()).toEqual(['false', '2']);
    await tapHeart();
    expect(heart()).toEqual(['true', '3']);
    feed.current = feedOf(['s1'], ['s2']);
    rerender(tab());
  }

  it('stays while the next page asks about more sessions', async () => {
    await likeThenLoadAnotherPage();
    expect(asked).toHaveLength(2);
    expect(heart()).toEqual(['true', '3']);
    await act(async () => asked[1].resolve({ bulkVoteSummaries: [summary('s1', 3, 1), summary('s2', 0, 0)] }));
    expect(heart()).toEqual(['true', '3']);
  });

  it('stays when that request fails', async () => {
    await likeThenLoadAnotherPage();
    await act(async () => asked[1].reject(new Error('timed out')));
    expect(heart()).toEqual(['true', '3']);
  });

  it('is not undone by an answer that was read before it', async () => {
    const { rerender } = render(tab());
    await act(async () => asked[0].resolve({ bulkVoteSummaries: [summary('s1', 2, 0)] }));
    feed.current = feedOf(['s1'], ['s2']);
    rerender(tab());
    await tapHeart();
    await act(async () => asked[1].resolve({ bulkVoteSummaries: [summary('s1', 2, 0), summary('s2', 0, 0)] }));
    expect(heart()).toEqual(['true', '3']);
    // The next tap knows which way it goes, and the like cost no second read.
    expect(asked).toHaveLength(2);
    expect(client.getQueryData(['bulkVoteSummaries', 'session', ['s1', 's2']])).toMatchObject([
      { entityId: 's1', userVote: 1 },
      { entityId: 's2' },
    ]);
  });
});
