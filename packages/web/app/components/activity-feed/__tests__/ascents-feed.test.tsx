import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vite-plus/test';
import { AscentsFeed } from '../ascents-feed';

const limited = { response: { errors: [{ extensions: { code: 'RATE_LIMITED' } }] } };
const mocks = vi.hoisted(() => ({ viewer: null as string | null, token: null as string | null, request: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({
  useWsAuthToken: () => ({ token: mocks.token, isLoading: false }),
  useSessionUserId: () => mocks.viewer,
}));
vi.mock('@/app/lib/i18n/document-locale-context', () => ({ useDocumentLocale: () => 'fr' }));
vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/app/lib/graphql/client', () => ({ createGraphQLHttpClient: () => ({ request: mocks.request }) }));
vi.mock('@/app/hooks/use-delete-tick', () => ({ useDeleteTick: () => ({}) }));
vi.mock('@/app/hooks/use-infinite-scroll', () => ({ useInfiniteScroll: () => ({ sentinelRef: null }) }));
vi.mock('@/app/components/climb-card/climb-icons', () => ({ default: () => null }));
vi.mock('../ascent-thumbnail', () => ({ default: () => null }));

function openFeed() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <AscentsFeed userId="climber" />
    </QueryClientProvider>,
  );
  return client;
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.viewer = null;
  mocks.token = null;
});

it('shows a retry for a failed viewer token rather than an empty logbook', () => {
  mocks.viewer = 'viewer';
  const invalidate = vi.spyOn(openFeed(), 'invalidateQueries');
  expect(mocks.request).not.toHaveBeenCalled();
  expect(screen.queryByText('ascentsFeed.empty')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByText('common:actions.retry'));
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['wsAuthToken'] });
});

it('offers guests retry and a sign-in link that returns to the same locale', async () => {
  mocks.request
    .mockRejectedValueOnce(limited)
    .mockResolvedValue({ userGroupedAscentsFeed: { groups: [], hasMore: false } });
  openFeed();
  const link = await screen.findByRole('link');
  expect(link.getAttribute('href')).toContain('callbackUrl=%2Ffr%2Fprofile%2Fclimber');
  fireEvent.click(screen.getByText('common:actions.retry'));
  await waitFor(() => expect(screen.getByText('ascentsFeed.empty')).toBeTruthy());
});

const page = (key: string, nextGroupPage: { offset: number; groupItemOffset: number } | null) => ({
  userGroupedAscentsFeed: {
    hasMore: !!nextGroupPage,
    nextGroupPage,
    groups: [
      {
        key,
        climbName: key,
        boardType: 'kilter',
        layoutId: 1,
        angle: 40,
        sendCount: 1,
        flashCount: 0,
        attemptCount: 0,
        items: [{ climbedAt: '2026-12-30T01:00:00Z' }],
      },
    ],
  },
});

it.each(['nextGroupPage', 'requiresSignIn'])(
  'uses whole groups for signed-in readers if %s is unknown',
  async (field) => {
    mocks.viewer = 'viewer';
    mocks.token = 'token';
    mocks.request
      .mockRejectedValueOnce(new Error(`Cannot query field "${field}"`))
      .mockResolvedValueOnce(page('Ridge', null));
    openFeed();
    expect(await screen.findByText('Ridge')).toBeTruthy();
    expect(mocks.request).toHaveBeenCalledTimes(2);
    const [document, variables] = mocks.request.mock.calls[1];
    expect(document).toContain('groups {');
    expect(document).not.toMatch(/nextGroupPage|groupItemOffset|requiresSignIn/);
    expect(variables).toEqual({ userId: 'climber', input: { limit: 10, offset: 0 } });
  },
);

it('offers sign-in without sending an unrestricted query to a legacy server for guests', async () => {
  mocks.request.mockRejectedValueOnce(new Error('Cannot query field "requiresSignIn"'));
  openFeed();
  expect(await screen.findByRole('link')).toBeTruthy();
  expect(screen.queryByText('common:actions.retry')).toBeNull();
  expect(mocks.request).toHaveBeenCalledOnce();
  expect(mocks.request.mock.calls[0][0]).toContain('requiresSignIn');
});

it('does not restart a partial group if the server rolls back while paging', async () => {
  mocks.viewer = 'viewer';
  mocks.token = 'token';
  mocks.request
    .mockResolvedValueOnce(page('Ridge', { offset: 0, groupItemOffset: 100 }))
    .mockRejectedValueOnce(new Error('Cannot query field "nextGroupPage"'));
  openFeed();
  fireEvent.click(await screen.findByText('common:comment.showMore'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('Ridge')).toBeTruthy();
  expect(mocks.request).toHaveBeenCalledTimes(2);
});

it('keeps previous groups and retries only the failed continuation, even inside a split group', async () => {
  const split = { offset: 0, groupItemOffset: 100 };
  const next = { offset: 1, groupItemOffset: 0 };
  mocks.request
    .mockResolvedValueOnce(page('Ridge', split))
    .mockRejectedValueOnce(limited)
    .mockResolvedValueOnce(page('Ridge', next))
    .mockResolvedValueOnce(page('Summit', null));
  openFeed();
  fireEvent.click(await screen.findByText('common:comment.showMore'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('Ridge')).toBeTruthy();
  fireEvent.click(screen.getByText('common:actions.retry'));
  // The continuation collapsed into the same card, leaving the sentinel in place.
  fireEvent.click(await screen.findByText('common:comment.showMore'));
  expect(await screen.findByText('Summit')).toBeTruthy();
  expect(screen.getAllByText('Ridge')).toHaveLength(1);
  expect(screen.queryByText('common:comment.showMore')).toBeNull();
  expect(mocks.request.mock.calls.map(([, { input }]) => input)).toEqual(
    [{ offset: 0 }, split, split, { offset: 1 }].map((position) => ({ limit: 10, ...position })),
  );
});
