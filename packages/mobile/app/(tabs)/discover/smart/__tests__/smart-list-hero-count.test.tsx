// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlaylistsAdapterProvider, type PlaylistsAdapter } from '@boardsesh/playlists-react';
import type { PlaylistDetailViewProps } from '../../../../../src/components/playlist';

// The count a smart list's header shows, over the real `useSmartPlaylist`: a
// list nothing has answered for has no count, and an empty one has 0.

const mocks = vi.hoisted(() => ({
  params: { type: 'LIKED_CLIMBS' } as { type: string; segment?: string },
  publishedCount: undefined as number | undefined,
  draftCount: undefined as number | undefined,
  execute: vi.fn(),
  view: null as unknown,
}));

vi.mock('expo-router', () => ({ useLocalSearchParams: () => mocks.params, router: { push: vi.fn() } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count === undefined ? key : `${options.count} ${key.split('.').at(-1)}`,
  }),
}));
vi.mock('@boardsesh/playlists-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/playlists-react')>()),
  useSmartPlaylistCounts: () => ({
    data: mocks.publishedCount === undefined ? undefined : [{ type: 'CREATED_CLIMBS', count: mocks.publishedCount }],
  }),
  useMyDraftClimbCount: () => ({ data: mocks.draftCount }),
}));
vi.mock('../../../../../src/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('../../../../../src/components/smart-list/use-smart-list-reader', () => ({
  useSmartListReader: () => ({ userId: 'climber', isReaderUnknown: false }),
}));
vi.mock('../../../../../src/lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../../../src/lib/graphql/use-auth-token', () => ({ useAuthToken: () => ({ isLoading: false }) }));
vi.mock('../../../../../src/providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../../../src/providers/queue-provider', () => ({ useIsSharedSession: () => false }));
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
vi.mock('../../../../../src/lib/playlists/use-playlist-activation', () => ({
  usePlaylistActivation: () => ({ activate: vi.fn(), addToQueue: { queue: vi.fn(), pendingPlacement: null } }),
}));
vi.mock('../../../../../src/components/climb-later/use-climb-later-list', () => ({ useClimbLaterList: () => null }));
vi.mock('../../../../../src/components/my-climbs/MyClimbsSegmentBar', () => ({ MyClimbsSegmentBar: () => null }));
vi.mock('../../../../../src/components/my-climbs/use-my-climbs-drafts', () => ({
  useMyClimbsDrafts: () => ({ query: {}, climbs: [], totalCount: undefined }),
}));
vi.mock('../../../../../src/components/smart-list/SmartListStates', () => ({
  SmartListLoadingState: () => 'loading',
  SmartListNotFoundState: () => 'not-found',
  SmartListSignInState: () => 'sign-in',
}));
vi.mock('../../../../../src/components/playlist', () => ({
  PlaylistFilterBar: () => null,
  PlaylistDetailView: (props: PlaylistDetailViewProps) => {
    mocks.view = props;
    return props.emptyMessage;
  },
}));

import SmartPlaylistDetail from '../[type]';

const FAILED = 'detail.errors.loadTitle';
const hero = () => (mocks.view as PlaylistDetailViewProps).hero;
const listOf = (climbCount: number) => ({
  smartPlaylist: {
    meta: { type: mocks.params.type, userId: 'climber', userName: 'Climber', climbCount },
    climbs: Array.from({ length: climbCount }, (_, index) => ({ uuid: `climb-${index}`, boardType: 'kilter' })),
    totalCount: climbCount,
    hasMore: false,
  },
});

function openList() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const adapter = { executeGraphQL: mocks.execute, recents: {} } as unknown as PlaylistsAdapter;
  return render(
    <QueryClientProvider client={queryClient}>
      <PlaylistsAdapterProvider value={adapter}>
        <SmartPlaylistDetail />
      </PlaylistsAdapterProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.params = { type: 'LIKED_CLIMBS' };
  mocks.publishedCount = undefined;
  mocks.draftCount = undefined;
  mocks.view = null;
  mocks.execute.mockReset().mockRejectedValue(new Error('401'));
});

describe('the count in a smart list’s header', () => {
  it('is unknown when the first load failed', async () => {
    const { container } = openList();
    await waitFor(() => expect(container.textContent).toBe(FAILED));
    expect(hero().climbCount).toBeUndefined();
    expect(hero().countLabel).toBeUndefined();
  });

  it.each([0, 2])('is what the list answered: %i', async (climbCount) => {
    mocks.execute.mockResolvedValue(listOf(climbCount));
    openList();
    await waitFor(() => expect(hero().climbCount).toBe(climbCount));
  });
});

describe('the count in My climbs’ header', () => {
  beforeEach(() => {
    mocks.params = { type: 'CREATED_CLIMBS' };
  });

  it('is unknown while the list loads, where the header is already up', () => {
    mocks.execute.mockReturnValue(new Promise(() => undefined));
    openList();
    expect(hero().climbCount).toBeUndefined();
    expect(hero().countLabel).toBeUndefined();
  });

  it('is the drafts alone when only they are known', async () => {
    mocks.draftCount = 3;
    const { container } = openList();
    await waitFor(() => expect(container.textContent).toBe(FAILED));
    expect(hero().climbCount).toBeUndefined();
    expect(hero().countLabel).toBe('3 draftCount');
  });

  it('keeps the published count Discover already read when the list itself failed', async () => {
    mocks.publishedCount = 8;
    mocks.draftCount = 3;
    const { container } = openList();
    await waitFor(() => expect(container.textContent).toBe(FAILED));
    expect(hero().climbCount).toBe(8);
    expect(hero().countLabel).toBe('8 climbCount · 3 draftCount');
  });

  it('still says 0 next to the drafts of a climber who published nothing', async () => {
    mocks.params = { type: 'CREATED_CLIMBS', segment: 'published' };
    mocks.draftCount = 3;
    mocks.execute.mockResolvedValue(listOf(0));
    openList();
    await waitFor(() => expect(hero().countLabel).toBe('0 climbCount · 3 draftCount'));
  });
});
