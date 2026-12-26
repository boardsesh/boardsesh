// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { PlaylistsAdapterProvider, type PlaylistsAdapter } from '@boardsesh/playlists-react';
import type { PlaylistDetailViewProps } from '../../../../../src/components/playlist';

// Whose Climb later is read before the profile has answered, which with no signal
// is never. Over the real store, the real `useSmartPlaylist` and the real stored
// id; what the list draws is in climb-later.test.

const mocks = vi.hoisted(() => ({
  params: { type: 'CLIMB_LATER' },
  isAuthenticated: true,
  profile: undefined as { id: string } | undefined,
  readLocalUserId: vi.fn<() => Promise<string | undefined>>(),
  execute: vi.fn(),
  view: null as unknown,
}));

vi.mock('expo-router', () => ({ useLocalSearchParams: () => mocks.params, router: { push: vi.fn() } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../../../src/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../../../src/lib/local-user-id', () => ({ readLocalUserId: mocks.readLocalUserId }));
vi.mock('../../../../../src/lib/graphql/hooks', () => ({ useProfile: () => ({ data: mocks.profile }) }));
vi.mock('../../../../../src/lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../../../src/lib/graphql/use-auth-token', () => ({ useAuthToken: () => ({ isLoading: false }) }));
vi.mock('../../../../../src/providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
}));
vi.mock('../../../../../src/providers/queue-provider', () => ({ useIsSharedSession: () => false }));
vi.mock('../../../../../src/providers/toast-provider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../../../../src/hooks/use-climb-filter-session', () => ({
  useClimbFilterSession: () => ({
    state: {
      querySelection: { filters: {}, boardFilters: {}, name: '', sort: { sortBy: 'position', sortOrder: 'asc' } },
      activeFilterCount: 0,
      sheetProps: null,
    },
    actions: { clearFilters: vi.fn(), openFilters: vi.fn() },
  }),
}));
vi.mock('../../../../../src/lib/playlists/smart-list-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../src/lib/playlists/smart-list-view')>()),
  smartListViewInput: () => undefined,
}));
vi.mock('../../../../../src/components/ClimbFilterSheet', () => ({ ClimbFilterSheet: () => null }));
vi.mock('../../../../../src/lib/playlist-pinned-chips-store', () => ({ playlistPinnedChipsStore: {} }));
vi.mock('../../../../../src/lib/playlists/playlist-sort-memory', () => ({
  readListSort: () => ({ sortBy: 'position', sortOrder: 'asc' }),
  writeListSort: vi.fn(),
}));
vi.mock('../../../../../src/lib/last-search-store', () => ({ boardConfigKey: () => 'board' }));
vi.mock('../../../../../src/hooks/use-personal-grades', () => ({ usePersonalGradesActive: () => false }));
vi.mock('../../../../../src/lib/graphql/hooks/search-grade-source', () => ({
  useSearchGradeSourceActive: () => false,
}));
vi.mock('../../../../../src/lib/graphql/offline-request', () => ({ offlineAwareRequest: vi.fn() }));
vi.mock('../../../../../src/lib/playlists/use-playlist-render-board', () => ({
  usePlaylistRenderBoard: () => ({ renderBoard: null }),
}));
vi.mock('../../../../../src/lib/playlists/playlist-climb-render-board', () => ({
  resolvePlaylistClimbRenderBoard: () => null,
}));
vi.mock('../../../../../src/lib/boards/climb-render-board', () => ({ formatRenderBoardLabel: () => 'board' }));
vi.mock('../../../../../src/lib/playlists/use-playlist-activation', () => ({
  usePlaylistActivation: () => ({ activate: vi.fn(), addToQueue: { queue: vi.fn(), pendingPlacement: null } }),
}));
vi.mock('../../../../../src/hooks/use-climb-later-taps', () => ({
  useClimbLaterTaps: () => ({ toggle: vi.fn(), takeOff: vi.fn() }),
}));
vi.mock('../../../../../src/components/climb-later/use-clear-climb-later', () => ({ useClearClimbLater: vi.fn() }));
vi.mock('../../../../../src/components/climb-later/ClimbLaterListMenu', () => ({ ClimbLaterListMenu: () => null }));
vi.mock('../../../../../src/components/climb-later/ClimbLaterListBusy', () => ({ ClimbLaterListBusy: () => null }));
vi.mock('../../../../../src/components/climb-later/climb-later-notes', () => ({
  ClimbLaterNotOnPhoneNote: () => null,
  useClimbLaterEmptyState: () => ({ icon: 'save', title: 'nothing-saved' }),
}));
vi.mock('../../../../../src/components/my-climbs/MyClimbsSegmentBar', () => ({ MyClimbsSegmentBar: () => null }));
vi.mock('../../../../../src/components/my-climbs/use-my-climbs-drafts', () => ({
  useMyClimbsDrafts: () => ({ query: {}, climbs: [], totalCount: 0 }),
}));
vi.mock('../../../../../src/components/smart-list/SmartListStates', () => ({
  SmartListLoadingState: () => 'loading',
  SmartListNotFoundState: () => 'not-found',
  SmartListSignInState: () => 'sign-in',
}));
vi.mock('../../../../../src/components/playlist', () => ({
  PlaylistFilterBar: () => null,
  PlaylistDetailView: ({ climbs, emptyMessage }: PlaylistDetailViewProps) =>
    climbs.map(({ uuid }) => uuid).join(' ') || emptyMessage,
}));

import SmartPlaylistDetail from '../[type]';

let queryClient: QueryClient;
const LISTS: Record<string, string[]> = { first: ['first-one', 'first-two'], second: ['second-one'], nobody: [] };

const adapter = { executeGraphQL: mocks.execute, recents: {} } as unknown as PlaylistsAdapter;
const page = () => (
  <QueryClientProvider client={queryClient}>
    <PlaylistsAdapterProvider value={adapter}>
      <SmartPlaylistDetail />
    </PlaylistsAdapterProvider>
  </QueryClientProvider>
);
const askedFor = () => mocks.execute.mock.calls.map(([, { input }]) => input.userId);

beforeEach(() => {
  mocks.params = { type: 'CLIMB_LATER' };
  mocks.isAuthenticated = true;
  mocks.profile = undefined;
  mocks.readLocalUserId.mockReset().mockResolvedValue('first');
  mocks.execute.mockReset().mockImplementation(async (_query, { input }) => {
    const climbs = LISTS[input.userId].map((uuid) => ({ uuid, name: uuid, boardType: 'kilter', angle: 40 }));
    return {
      smartPlaylist: {
        meta: { type: input.type, userId: input.userId, userName: '', climbCount: climbs.length },
        climbs,
        totalCount: climbs.length,
        hasMore: false,
      },
    };
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, networkMode: 'offlineFirst' } } });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => climbLaterStore.reset());

describe('Climb later before the profile has answered', () => {
  it('reads the list of the climber this phone knows', async () => {
    const { container } = render(page());
    await waitFor(() => expect(container.textContent).toBe('first-one first-two'));
    expect(askedFor()).toEqual(['first']);
  });

  it('keeps loading, and never says nothing is saved, while nobody knows whose list it is', async () => {
    let answer: (userId: string | undefined) => void = () => undefined;
    mocks.readLocalUserId.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { container, rerender } = render(page());
    await waitFor(() => expect(mocks.readLocalUserId).toHaveBeenCalled());
    expect(container.textContent).toBe('loading');
    answer(undefined);
    await waitFor(() => expect(queryClient.getQueryState(['storedJwtUserId'])?.status).toBe('success'));
    expect(container.textContent).toBe('loading');
    expect(mocks.execute).not.toHaveBeenCalled();

    mocks.profile = { id: 'nobody' };
    rerender(page());
    await waitFor(() => expect(container.textContent).toBe('nothing-saved'));
  });

  it('does not read twice when the profile answers with the same climber', async () => {
    const { container, rerender } = render(page());
    await waitFor(() => expect(container.textContent).toBe('first-one first-two'));
    mocks.profile = { id: 'first' };
    rerender(page());
    expect(container.textContent).toBe('first-one first-two');
    expect(askedFor()).toEqual(['first']);
  });
});

describe('Climb later when the account changes', () => {
  it('shows none of the previous climber’s list, signed out or as the next climber', async () => {
    const { container, rerender } = render(page());
    await waitFor(() => expect(container.textContent).toBe('first-one first-two'));

    // The last render's effects first, so none of them reads into the emptied cache.
    await act(async () => undefined);
    // A sign-out clears every query, and a sign-in resets the stored id.
    queryClient.clear();
    mocks.isAuthenticated = false;
    rerender(page());
    expect(container.textContent).toBe('sign-in');

    let answer: (userId: string) => void = () => undefined;
    mocks.readLocalUserId.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    void queryClient.resetQueries({ queryKey: ['storedJwtUserId'], exact: true });
    mocks.isAuthenticated = true;
    rerender(page());
    expect(container.textContent).toBe('loading');
    answer('second');
    await waitFor(() => expect(container.textContent).toBe('second-one'));
    expect(askedFor()).toEqual(['first', 'second']);
  });

  it('drops the rows at once when the id changes under it, cache and all', async () => {
    const { container } = render(page());
    await waitFor(() => expect(container.textContent).toBe('first-one first-two'));
    mocks.execute.mockImplementation(() => new Promise(() => undefined));
    act(() => void queryClient.setQueryData(['storedJwtUserId'], 'second'));
    await waitFor(() => expect(container.textContent).toBe('loading'));
  });
});

it('leaves every other smart list waiting for the profile', async () => {
  mocks.params = { type: 'LIKED_CLIMBS' };
  const { rerender } = render(page());
  await act(() => vi.dynamicImportSettled());
  expect(mocks.readLocalUserId).not.toHaveBeenCalled();
  // Another screen reads the stored id.
  queryClient.setQueryData(['storedJwtUserId'], 'first');
  rerender(page());
  await act(async () => undefined);
  expect(mocks.execute).not.toHaveBeenCalled();
});
