import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { countComments } from '../../lib/climb-videos/one-conversation';
import type { CommentedOn } from '../../lib/comments/comment-requests';

/** Changes the number of comments on screen, and hears later whether that was right. */
export type CountBy = (by: number) => (isDone: boolean) => void;

/** `listed`: how many a video says it has. Not for anything else. */
export function useCountComments({ entityType, entityId }: CommentedOn, listed?: number): CountBy {
  const client = useQueryClient();
  return useCallback(
    (by) => countComments(client, { entityType, entityId }, by, listed),
    [client, entityType, entityId, listed],
  );
}
