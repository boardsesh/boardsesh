import type { QueryClient } from '@tanstack/react-query';
import type { AddCommentMutationVariables } from '@boardsesh/graphql/operations';
import type { Comment } from '@boardsesh/shared-schema';
import { commentsHere, hasNewest } from './comment-cache';
import { readComments, type CommentedOn } from './comment-requests';

// A comment can go up while its answer gets lost on the way back. Sending it again would put it there twice, and
// the server can't tell that from somebody who means it.

type Written = Pick<AddCommentMutationVariables['input'], 'body' | 'parentCommentUuid'>;

/** A comment that was sent, and what the phone knew right before. */
export type CommentTry = {
  on: CommentedOn;
  body: string;
  parent: string | null;
  /** The comments this phone had. The same words among those are from another time. */
  before: ReadonlySet<string>;
  /** Null when the phone had the newest ones, and `before` is enough to go by. */
  since: number | null;
};

const NEWEST = 20;
/** The clocks of a phone and the server can be this far apart. */
const CLOCK_SLACK_MS = 10 * 60_000;

export const rememberTry = (
  client: Pick<QueryClient, 'getQueriesData' | 'getQueryData'>,
  on: CommentedOn,
  { body, parentCommentUuid }: Written,
  now: Date,
): CommentTry => ({
  on,
  body,
  parent: parentCommentUuid ?? null,
  before: new Set(commentsHere(client, on).map(({ uuid }) => uuid)),
  since: hasNewest(client, on, parentCommentUuid ?? null) ? null : now.getTime() - CLOCK_SLACK_MS,
});

export const isSameTry = (
  last: CommentTry | null,
  { entityType, entityId }: CommentedOn,
  { body, parentCommentUuid }: Written,
): last is CommentTry =>
  last !== null &&
  last.on.entityType === entityType &&
  last.on.entityId === entityId &&
  last.body === body &&
  last.parent === (parentCommentUuid ?? null);

/** Theirs, new, with the same words in the same place. Fails when the server can't be asked. */
export async function findLostComment(
  { on, body, parent, before, since }: CommentTry,
  userId: string | undefined,
): Promise<Comment | null> {
  if (!userId) {
    return null;
  }
  const { comments } = await readComments(on, parent, NEWEST, 0);
  return (
    comments.find(
      (each) =>
        each.userId === userId &&
        each.body === body &&
        !before.has(each.uuid) &&
        (since === null || Date.parse(each.createdAt) >= since),
    ) ?? null
  );
}
