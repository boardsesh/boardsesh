import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { PlaylistsAdapterProvider, type ExecutePlaylistsGraphQL, type PlaylistsAdapter } from '../adapter';
import { noopRecentsAdapter } from '../recents-adapter';
import { useUserPlaylists } from '../use-user-playlists';
import {
  GET_ALL_USER_PLAYLISTS,
  GET_LIBRARY_PLAYLISTS,
  type Playlist,
  type PlaylistLibrarySource,
} from '@boardsesh/graphql/operations/playlists';

function makePlaylist(uuid: string): Playlist {
  return {
    id: uuid,
    uuid,
    boardType: 'kilter',
    layoutId: 1,
    name: `Playlist ${uuid}`,
    isPublic: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    climbCount: 1,
    followerCount: 0,
    isFollowedByMe: false,
    isPinnedByMe: false,
  };
}

type AllUserPlaylistsResponse = {
  allUserPlaylists: { playlists: Playlist[]; totalCount: number; hasMore: boolean };
};

function buildWrapper(executeGraphQL: ExecutePlaylistsGraphQL) {
  const adapter: PlaylistsAdapter = { executeGraphQL, recents: noopRecentsAdapter };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PlaylistsAdapterProvider value={adapter}>{children}</PlaylistsAdapterProvider>
  );
  return { wrapper };
}

// The hook deliberately console.errors on a page failure; keep the test output
// clean while still exercising the failure path.
let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  consoleError.mockRestore();
});

describe('useUserPlaylists (shared) — background pagination failure', () => {
  it('flags hasLoadMoreError after three failed pages, then retryLoadMore re-arms and clears it on success', async () => {
    let call = 0;
    const executeGraphQL = vi.fn(async (): Promise<AllUserPlaylistsResponse> => {
      call += 1;
      // Page 0 (mount): succeeds, more pages remain.
      if (call === 1) {
        return { allUserPlaylists: { playlists: [makePlaylist('p0')], totalCount: 100, hasMore: true } };
      }
      // Pages 2–4 (three loadMore attempts): fail.
      if (call <= 4) {
        throw new Error('boom');
      }
      // Retry: succeeds, list now exhausted.
      return { allUserPlaylists: { playlists: [makePlaylist('p1')], totalCount: 100, hasMore: false } };
    }) as unknown as ExecutePlaylistsGraphQL;

    const { wrapper } = buildWrapper(executeGraphQL);
    const { result } = renderHook(() => useUserPlaylists({ token: 'tok' }), { wrapper });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.playlists).toHaveLength(1);
    expect(result.current.hasMore).toBe(true);
    expect(result.current.hasLoadMoreError).toBe(false);

    // Three consecutive failures freeze pagination and surface the error.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await act(async () => {
        result.current.loadMore();
      });
      await waitFor(() => expect(result.current.isLoadingMore).toBe(false));
    }
    expect(result.current.hasLoadMoreError).toBe(true);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.playlists).toHaveLength(1);

    // Manual retry re-arms hasMore, re-fetches the failed page, and clears the error.
    await act(async () => {
      result.current.retryLoadMore();
    });
    await waitFor(() => expect(result.current.hasLoadMoreError).toBe(false));
    expect(result.current.playlists).toHaveLength(2);
    expect(result.current.hasMore).toBe(false);
    expect(executeGraphQL).toHaveBeenCalledTimes(5);
  });

  it('retryLoadMore is a no-op while a fetch is already in flight', async () => {
    let resolveInitial: (() => void) | undefined;
    const executeGraphQL = vi.fn(
      () =>
        new Promise<AllUserPlaylistsResponse>((resolve) => {
          resolveInitial = () => resolve({ allUserPlaylists: { playlists: [], totalCount: 0, hasMore: false } });
        }),
    ) as unknown as ExecutePlaylistsGraphQL;

    const { wrapper } = buildWrapper(executeGraphQL);
    const { result } = renderHook(() => useUserPlaylists({ token: 'tok' }), { wrapper });

    // Initial page is in flight (isFetchingRef is set).
    expect(result.current.isLoading).toBe(true);
    expect(executeGraphQL).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.retryLoadMore();
    });
    // Guarded by isFetchingRef → no second request.
    expect(executeGraphQL).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveInitial?.();
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });
});

describe('useUserPlaylists (shared) — refresh during pagination', () => {
  it.each(['success', 'failure'] as const)(
    'replaces old pages after reconnect while pagination settles with %s',
    async (outcome) => {
      let finishPage: ((response: AllUserPlaylistsResponse) => void) | undefined;
      let failPage: ((error: Error) => void) | undefined;
      const executeGraphQL = vi
        .fn()
        .mockResolvedValueOnce({
          allUserPlaylists: { playlists: [makePlaylist('offline-page-zero')], totalCount: 2, hasMore: true },
        })
        .mockImplementationOnce(
          () =>
            new Promise<AllUserPlaylistsResponse>((resolve, reject) => {
              finishPage = resolve;
              failPage = reject;
            }),
        )
        .mockResolvedValueOnce({
          allUserPlaylists: { playlists: [makePlaylist('server-page-zero')], totalCount: 1, hasMore: false },
        });
      const { wrapper } = buildWrapper(executeGraphQL as ExecutePlaylistsGraphQL);
      const { result } = renderHook(() => useUserPlaylists({ token: 'tok' }), { wrapper });

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      act(() => result.current.loadMore());
      expect(executeGraphQL).toHaveBeenCalledTimes(2);

      // Reconnect and returning focus can both request a refresh while the
      // next page is out. One eventual page-zero replacement must win.
      act(() => {
        result.current.refetch();
        result.current.refetch();
      });
      expect(executeGraphQL).toHaveBeenCalledTimes(2);

      await act(async () => {
        if (outcome === 'failure') {
          failPage?.(new Error('connection lost during pagination'));
        } else {
          finishPage?.({
            allUserPlaylists: { playlists: [makePlaylist('server-page-one')], totalCount: 2, hasMore: false },
          });
        }
      });
      await waitFor(() =>
        expect(result.current.playlists.map((playlist) => playlist.uuid)).toEqual(['server-page-zero']),
      );
      expect(executeGraphQL).toHaveBeenCalledTimes(3);
      expect(executeGraphQL.mock.calls[2]?.[1]).toMatchObject({ input: { page: 0 } });
      expect(result.current.hasMore).toBe(false);
      expect(result.current.isLoading).toBe(false);
      expect(result.current.isLoadingMore).toBe(false);
      expect(result.current.hasError).toBe(false);
      expect(result.current.hasLoadMoreError).toBe(false);
    },
  );
});

describe('useUserPlaylists (shared) — library source (#8387)', () => {
  it('sends the owned list exactly as before when no source is given', async () => {
    const executeGraphQL = vi.fn(async (): Promise<AllUserPlaylistsResponse> => ({
      allUserPlaylists: { playlists: [makePlaylist('p0')], totalCount: 1, hasMore: false },
    })) as unknown as ExecutePlaylistsGraphQL;
    const { wrapper } = buildWrapper(executeGraphQL);
    const { result } = renderHook(() => useUserPlaylists({ token: 'tok', boardType: 'kilter', layoutId: 1 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(executeGraphQL).toHaveBeenCalledWith(GET_ALL_USER_PLAYLISTS, {
      input: { boardType: 'kilter', layoutId: 1, page: 0, pageSize: 20 },
    });
  });

  it('asks for the chosen source with the library document, and refetches page 0 when it changes', async () => {
    const executeGraphQL = vi.fn(async (): Promise<AllUserPlaylistsResponse> => ({
      allUserPlaylists: { playlists: [makePlaylist('p0')], totalCount: 1, hasMore: false },
    })) as unknown as ExecutePlaylistsGraphQL;
    const { wrapper } = buildWrapper(executeGraphQL);
    const { result, rerender } = renderHook(
      ({ source }: { source: PlaylistLibrarySource }) => useUserPlaylists({ token: 'tok', source }),
      { wrapper, initialProps: { source: 'SAVED' as PlaylistLibrarySource } },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(executeGraphQL).toHaveBeenLastCalledWith(GET_LIBRARY_PLAYLISTS, {
      input: { source: 'SAVED', boardType: undefined, layoutId: undefined, page: 0, pageSize: 20 },
    });

    rerender({ source: 'OWNED' });
    await waitFor(() =>
      expect(executeGraphQL).toHaveBeenLastCalledWith(GET_LIBRARY_PLAYLISTS, {
        input: { source: 'OWNED', boardType: undefined, layoutId: undefined, page: 0, pageSize: 20 },
      }),
    );
  });
});

describe('useUserPlaylists (shared) — saved playlists', () => {
  it('asks for the saved source with the other-boards count, and owned lists stay as they were', async () => {
    const executeGraphQL = vi.fn(async (_document: string, _variables: unknown) => ({
      allUserPlaylists: { playlists: [makePlaylist('s1')], totalCount: 1, hasMore: false, otherBoardsCount: 4 },
    })) as unknown as ExecutePlaylistsGraphQL;
    const { wrapper } = buildWrapper(executeGraphQL);
    const { result } = renderHook(
      () => useUserPlaylists({ token: 't', source: 'SAVED', countOtherBoards: true, boardType: 'kilter', layoutId: 1 }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.otherBoardsCount).toBe(4));
    const [document, variables] = vi.mocked(executeGraphQL).mock.calls[0];
    expect(String(document)).toContain('otherBoardsCount');
    expect(variables).toEqual({ input: { source: 'SAVED', boardType: 'kilter', layoutId: 1, page: 0, pageSize: 20 } });

    const owned = vi.fn(async () => ({
      allUserPlaylists: { playlists: [], totalCount: 0, hasMore: false },
    })) as unknown as ExecutePlaylistsGraphQL;
    const { wrapper: ownedWrapper } = buildWrapper(owned);
    const { result: ownedResult } = renderHook(() => useUserPlaylists({ token: 't', boardType: 'kilter' }), {
      wrapper: ownedWrapper,
    });
    await waitFor(() => expect(ownedResult.current.isLoading).toBe(false));
    const [ownedDocument, ownedVariables] = vi.mocked(owned).mock.calls[0];
    expect(String(ownedDocument)).not.toContain('otherBoardsCount');
    expect(ownedVariables).toEqual({ input: { boardType: 'kilter', layoutId: undefined, page: 0, pageSize: 20 } });
    expect(ownedResult.current.otherBoardsCount).toBeNull();
  });
});

describe('useUserPlaylists (shared) — caller-supplied document', () => {
  it('sends the given document with the variables the hook would have sent, for owned and saved lists', async () => {
    const executeGraphQL = vi.fn(async (_document: string, _variables: unknown) => ({
      allUserPlaylists: { playlists: [makePlaylist('p0')], totalCount: 1, hasMore: false },
    })) as unknown as ExecutePlaylistsGraphQL;
    const { wrapper } = buildWrapper(executeGraphQL);
    const ownDocument = 'query OwnWithCovers { allUserPlaylists { totalCount } }';
    const savedDocument = 'query SavedWithCovers { allUserPlaylists { totalCount } }';
    const { result } = renderHook(
      () => useUserPlaylists({ token: 't', boardType: 'kilter', layoutId: 1, pageSize: 6, document: ownDocument }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(executeGraphQL).toHaveBeenLastCalledWith(ownDocument, {
      input: { boardType: 'kilter', layoutId: 1, page: 0, pageSize: 6 },
    });

    const { result: savedResult } = renderHook(
      () =>
        useUserPlaylists({
          token: 't',
          source: 'SAVED',
          countOtherBoards: true,
          boardType: 'kilter',
          layoutId: 1,
          pageSize: 6,
          document: savedDocument,
        }),
      { wrapper },
    );
    await waitFor(() => expect(savedResult.current.isLoading).toBe(false));
    expect(executeGraphQL).toHaveBeenLastCalledWith(savedDocument, {
      input: { source: 'SAVED', boardType: 'kilter', layoutId: 1, page: 0, pageSize: 6 },
    });
  });
});
