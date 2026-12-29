// @vitest-environment jsdom
import { GET_MY_BOARDS } from '@boardsesh/graphql/operations/boards';
import { GET_VIDEO_BOARDS } from '@boardsesh/graphql/operations/video-boards';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { myBoardsQueryKey } from '../../../lib/graphql/query-keys';
import { useSearchedBoards } from '../use-searched-boards';
import { CAVE } from './logs-and-boards';

const { request, downloads } = vi.hoisted(() => ({ request: vi.fn(), downloads: [] as UserBoard[] }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../../lib/graphql/hooks', () => import('../../../lib/graphql/hooks/use-my-boards'));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: { ...CAVE, sizeId: 2, boardId: 15 } }),
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../settings/offline-boards', () => ({ useOfflineBoards: () => downloads }));
vi.mock('../use-board-searches', () => ({ isStuck: () => false }));

afterEach(() => {
  cleanup();
  request.mockReset();
  downloads.length = 0;
});

it('retains the active ID when only a legacy downloaded card is available', () => {
  downloads.push({ ...CAVE, sizeId: 2 });
  request.mockReturnValue(new Promise(() => {}));
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useSearchedBoards(true), { wrapper });
  expect(result.current.walls.map(({ boardId }) => boardId)).toEqual([15]);
});

it('requests physical IDs once for video import even with a fresh ordinary roster', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  const ordinary = { myBoards: { boards: [CAVE], hasMore: false, totalCount: 1 } };
  const key = myBoardsQueryKey({ limit: 50 });
  client.setQueryData(key, ordinary);
  request.mockResolvedValue({ myBoards: { ...ordinary.myBoards, boards: [{ ...CAVE, boardId: 17 }] } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  // Both the name list and the hold editor read this roster.
  const { result, rerender } = renderHook((offline) => [useSearchedBoards(offline), useSearchedBoards(offline)], {
    wrapper,
    initialProps: false,
  });
  await waitFor(() => expect(result.current.map(({ walls }) => walls[0]?.boardId)).toEqual([17, 17]));
  expect(result.current[0].knownWalls.map(({ sizeId }) => sizeId)).toEqual([CAVE.sizeId]);
  expect(request).toHaveBeenCalledExactlyOnceWith(GET_VIDEO_BOARDS, { input: { limit: 50 } });
  expect(GET_VIDEO_BOARDS).toMatch(/\bboardId\b/);
  expect(GET_MY_BOARDS).not.toMatch(/\bboardId\b/);
  expect(client.getQueryData(key)).toEqual(ordinary);
  rerender(true);
  expect(result.current[0].walls).toEqual([]);
  expect(result.current[0].knownWalls[0].boardId).toBe(17);
});
