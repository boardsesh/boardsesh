import type { Comment, CommentConnection } from '@boardsesh/shared-schema';

export function comment(uuid: string, body: string, rest: Partial<Comment> = {}): Comment {
  return {
    uuid,
    userId: 'user-1',
    userDisplayName: 'Alex',
    entityType: 'climb',
    entityId: 'climb-1',
    body,
    isDeleted: false,
    replyCount: 0,
    upvotes: 0,
    downvotes: 0,
    voteScore: 0,
    userVote: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...rest,
  };
}

/** The part of a thread the server gives for one read. Like the server, it refuses more than 100 at once. */
export function readPartOf(all: Comment[], offset = 0, limit = 20): CommentConnection {
  if (limit < 1 || limit > 100 || offset < 0) {
    throw new RangeError(`The server refuses offset ${offset} with limit ${limit}`);
  }
  const comments = all.slice(offset, offset + limit);
  return { comments, totalCount: all.length, hasMore: offset + comments.length < all.length };
}
