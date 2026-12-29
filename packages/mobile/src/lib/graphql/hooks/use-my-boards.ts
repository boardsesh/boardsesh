import { GET_MY_BOARDS, type GetMyBoardsQueryResponse } from '@boardsesh/graphql/operations/boards';
import { GET_VIDEO_BOARDS } from '@boardsesh/graphql/operations/video-boards';
import type { MyBoardsInput } from '@boardsesh/shared-schema';
import { useQuery } from '@tanstack/react-query';
import { getHttpClient } from '../client';
import { myBoardsQueryKey } from '../query-keys';

export function useMyBoards(input?: MyBoardsInput, options?: { enabled?: boolean; withBoardIds?: boolean }) {
  const key = myBoardsQueryKey(input);
  const document = options?.withBoardIds ? GET_VIDEO_BOARDS : GET_MY_BOARDS;
  return useQuery({
    queryKey: options?.withBoardIds ? [...key, 'withBoardIds'] : key,
    queryFn: () => getHttpClient().request<GetMyBoardsQueryResponse>(document, { input }),
    select: (response) => response.myBoards,
    enabled: options?.enabled ?? true,
  });
}
