import type { Comment } from '@boardsesh/shared-schema';

/** The replies to one comment, as far as they are here. Newest first, as the server has them. */
export type Replies = { comments: readonly Comment[] | undefined; hasFailed: boolean };

export type RepliesState = 'closed' | 'loading' | 'failed' | 'open';

export type ThreadRow =
  | { kind: 'comment'; key: string; comment: Comment; isReply: boolean }
  /** What opens the replies to a comment, and closes them again. */
  | { kind: 'replies'; key: string; of: string; count: number; state: RepliesState };

const stateOf = (replies: Replies | undefined): RepliesState => {
  if (!replies) {
    return 'closed';
  }
  if (replies.comments) {
    return 'open';
  }
  return replies.hasFailed ? 'failed' : 'loading';
};

/** The comments as one list, newest first, with the replies that are open under theirs in the order they were written. */
export function threadRows(
  comments: readonly Comment[],
  replies: ReadonlyMap<string, Replies>,
  gone: ReadonlySet<string>,
): readonly ThreadRow[] {
  // A page can begin with what the last one ended with, when a comment came in between.
  const seen = new Set<string>();
  return comments.flatMap((comment): ThreadRow[] => {
    const { uuid } = comment;
    if (seen.has(uuid) || gone.has(uuid)) {
      return [];
    }
    seen.add(uuid);
    const under = replies.get(uuid);
    const state = stateOf(under);
    // `filter` made a list of its own, so turning that around changes nothing for anybody else.
    const shown = (under?.comments ?? []).filter((reply) => !gone.has(reply.uuid) && !reply.isDeleted).reverse();
    const count = state === 'open' ? shown.length : comment.replyCount;
    if (comment.isDeleted && count === 0) {
      return [];
    }
    return [
      { kind: 'comment', key: uuid, comment, isReply: false },
      ...shown.map((reply): ThreadRow => ({ kind: 'comment', key: reply.uuid, comment: reply, isReply: true })),
      ...(count > 0 ? [{ kind: 'replies', key: `${uuid} replies`, of: uuid, count, state } as const] : []),
    ];
  });
}
