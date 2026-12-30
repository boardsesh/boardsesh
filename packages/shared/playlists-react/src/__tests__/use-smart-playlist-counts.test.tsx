import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { GET_MY_SMART_PLAYLIST_COUNTS } from '@boardsesh/graphql/operations/playlists';
import { GET_MY_SMART_PLAYLIST_COUNTS_FOR_BOARD } from '@boardsesh/graphql/operations/smart-playlist-counts-for-board';
import { PlaylistsAdapterProvider } from '../adapter';
import { noopRecentsAdapter } from '../recents-adapter';
import { useSmartPlaylistCounts } from '../use-smart-playlist-counts';

const BOARD = { boardUuid: 'board-1', sizeId: 10, angle: 40 };

it('counts for one board apart from the counts without one', async () => {
  const execute = vi.fn(async (_operation: unknown, variables: object) => ({
    mySmartPlaylistCounts: [{ type: 'RECOMMENDED_FRESH', count: 'boardUuid' in variables ? 3 : 0 }],
  }));
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <PlaylistsAdapterProvider value={{ executeGraphQL: execute as never, recents: noopRecentsAdapter }}>
        {children}
      </PlaylistsAdapterProvider>
    </QueryClientProvider>
  );
  const { result, rerender } = renderHook(
    ({ board }: { board?: typeof BOARD }) => useSmartPlaylistCounts({ token: 'token-1', isAuthenticated: true, board }),
    { wrapper, initialProps: { board: BOARD } as { board?: typeof BOARD } },
  );
  await waitFor(() => expect(result.current.data?.[0].count).toBe(3));
  expect(execute).toHaveBeenLastCalledWith(GET_MY_SMART_PLAYLIST_COUNTS_FOR_BOARD, BOARD);
  rerender({});
  await waitFor(() => expect(result.current.data?.[0].count).toBe(0));
  expect(execute).toHaveBeenLastCalledWith(GET_MY_SMART_PLAYLIST_COUNTS, {});
});
