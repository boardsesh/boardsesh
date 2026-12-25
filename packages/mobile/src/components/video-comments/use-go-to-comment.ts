import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommentsAt } from '../video-player/open-video';
import type { ThreadRow } from './thread-rows';
import type { useCommentThread } from './use-comment-thread';

/** This many pages further down it stops looking. The comments are open either way. */
export const MOST_PAGES = 10;

type Thread = Pick<
  ReturnType<typeof useCommentThread>,
  'rows' | 'status' | 'isAsking' | 'hasFailed' | 'hasMore' | 'loadMore' | 'openReplies'
>;

const isComment = (row: ThreadRow, uuid: string | null) => row.kind === 'comment' && row.key === uuid;

/**
 * Finds the comment that a notice is about: loads down to it, and opens the replies it is in. One that isn't
 * there any more leaves the comments as they are.
 */
export function useGoToComment(at: CommentsAt | null, thread: Thread) {
  const { rows, status, isAsking, hasFailed, hasMore, loadMore, openReplies } = thread;
  // Both stay what they were when the comments opened.
  const [{ commentUuid, parentCommentUuid }] = useState<CommentsAt>(
    () => at ?? { commentUuid: null, parentCommentUuid: null },
  );
  const [isLooking, setLooking] = useState(commentUuid !== null);
  const [found, setFound] = useState<string | null>(null);
  const pages = useRef(0);
  const above = parentCommentUuid ?? commentUuid;

  const isHere = rows.some((row) => isComment(row, commentUuid));
  const isAboveHere = rows.some((row) => isComment(row, above));
  const isClosed = rows.some((row) => row.kind === 'replies' && row.of === above && row.state === 'closed');
  useEffect(() => {
    if (!isLooking || status !== 'ready') {
      return;
    }
    if (isHere) {
      setFound(commentUuid);
      setLooking(false);
    } else if (isAsking) {
      // What is here can be from an earlier visit, before the comment was written.
    } else if (isAboveHere && isClosed && above) {
      openReplies(above);
    } else if (!isAboveHere && hasMore && !hasFailed && pages.current < MOST_PAGES) {
      pages.current += 1;
      loadMore();
    } else {
      setLooking(false);
    }
  }, [
    isLooking,
    status,
    isHere,
    isAsking,
    isAboveHere,
    isClosed,
    hasMore,
    hasFailed,
    commentUuid,
    above,
    openReplies,
    loadMore,
    rows,
  ]);
  return {
    /** The comment to scroll to and to mark, once it is in the list. */
    found,
    /** They went looking themselves. */
    stop: useCallback(() => setLooking(false), []),
  };
}
