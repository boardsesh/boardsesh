import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type {
  DiscoverablePlaylist,
  SearchPlaylistsQueryVariables,
  SearchPlaylistsResult,
} from '@boardsesh/graphql/operations/playlists';
import { PlaylistsAdapterProvider, type ExecutePlaylistsGraphQL, type PlaylistsAdapter } from '../adapter';
import { noopRecentsAdapter } from '../recents-adapter';
import { flattenSearchPages, usePlaylistSearch } from '../use-playlist-search';

function playlist(uuid: string, boardType = 'kilter', layoutId: number | null = 1): DiscoverablePlaylist {
  return {
    id: uuid,
    uuid,
    boardType,
    layoutId,
    primaryLayoutId: layoutId,
    name: `Warmups ${uuid}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    climbCount: 12,
    creatorId: 'sam',
    creatorName: 'Sam',
    isGeneratedRecommendation: false,
  };
}

function page(uuids: string[], hasMore: boolean, creatorCount = 0): SearchPlaylistsResult {
  return {
    playlists: uuids.map((uuid) => playlist(uuid)),
    totalCount: 40,
    hasMore,
    creators: Array.from({ length: creatorCount }, (_, index) => ({
      userId: `u${index}`,
      displayName: `Sam ${index}`,
      avatarUrl: null,
      playlistCount: 3,
    })),
  };
}

function setup(responses: SearchPlaylistsResult[]) {
  let call = 0;
  const execute = vi.fn(async () => ({ searchPlaylists: responses[Math.min(call++, responses.length - 1)] }));
  const adapter: PlaylistsAdapter = {
    executeGraphQL: execute as unknown as ExecutePlaylistsGraphQL,
    recents: noopRecentsAdapter,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <PlaylistsAdapterProvider value={adapter}>{children}</PlaylistsAdapterProvider>
    </QueryClientProvider>
  );
  return { execute, wrapper };
}

function sentInput(execute: ReturnType<typeof vi.fn>, call: number): SearchPlaylistsQueryVariables['input'] {
  return (execute.mock.calls[call] as unknown as [string, SearchPlaylistsQueryVariables])[1].input;
}

describe('usePlaylistSearch', () => {
  it('sends nothing for a blank query', () => {
    const { execute, wrapper } = setup([page(['a'], false)]);
    const { result } = renderHook(() => usePlaylistSearch({ input: { query: '  ' } }), { wrapper });
    expect(execute).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.playlists).toEqual([]);
  });

  it('passes the scope fields through and pages by the rows the server sent', async () => {
    const { execute, wrapper } = setup([page(['a', 'b'], true, 2), page(['b', 'c'], false)]);
    const { result } = renderHook(
      () =>
        usePlaylistSearch({
          input: { query: 'warm', boardType: 'kilter', preferBoardType: 'kilter', preferLayoutId: 1 },
          pageSize: 2,
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSettled).toBe(true));
    expect(sentInput(execute, 0)).toEqual({
      query: 'warm',
      boardType: 'kilter',
      preferBoardType: 'kilter',
      preferLayoutId: 1,
      limit: 2,
      offset: 0,
    });
    expect(result.current.creators).toHaveLength(2);
    expect(result.current.totalCount).toBe(40);

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.playlists.map((row) => row.uuid)).toEqual(['a', 'b', 'c']));
    // Offset counts what the server sent, not what survived de-duplication.
    expect(sentInput(execute, 1).offset).toBe(2);
    // The Climbers section stays the first page's.
    expect(result.current.creators).toHaveLength(2);
    expect(result.current.hasMore).toBe(false);
  });

  it('asks for one page per end-reach, never a drain', async () => {
    const { execute, wrapper } = setup([page(['a'], true), page(['b'], true), page(['c'], true)]);
    const { result } = renderHook(() => usePlaylistSearch({ input: { query: 'warm' }, pageSize: 1 }), { wrapper });
    await waitFor(() => expect(result.current.isSettled).toBe(true));
    act(() => {
      result.current.loadMore();
      result.current.loadMore();
    });
    await waitFor(() => expect(result.current.playlists).toHaveLength(2));
    expect(execute).toHaveBeenCalledTimes(2);
  });
});

describe('flattenSearchPages', () => {
  it('keeps the server order and the first copy of a repeated uuid', () => {
    const rows = flattenSearchPages([page(['mine', 'brand'], true), page(['brand', 'other'], false)]);
    expect(rows.map((row) => row.uuid)).toEqual(['mine', 'brand', 'other']);
  });
});
