import type { QueryClient } from '@tanstack/react-query';
import type { Comment } from '@boardsesh/shared-schema';
import { refreshVideoLists } from '../climb-videos/video-lists';
import { patchTickSocial } from '../graphql/hooks/tick-social-cache';
import type { CommentedOn } from './comment-requests';

// Every query about the comments on one thing starts with this, so a block (`their-rows.ts`) and a new comment
// (`useAddComment`) reach them all.
const commentsKey = ({ entityType, entityId }: CommentedOn) => ['comments', entityType, entityId] as const;
/** In pages. The sheet for comments on everything else reads one list, under `commentsKey` itself. */
export const threadKey = (on: CommentedOn) => [...commentsKey(on), 'thread'] as const;
export const repliesKey = (on: CommentedOn, commentUuid: string) =>
  [...commentsKey(on), 'replies', commentUuid] as const;

type Client = Pick<QueryClient, 'cancelQueries' | 'getQueriesData' | 'setQueryData' | 'invalidateQueries'>;
type Page = { comments: readonly Comment[] };
type Change = (comments: readonly Comment[]) => readonly Comment[];

const isPage = (value: unknown): value is Page =>
  typeof value === 'object' && value !== null && Array.isArray((value as Page).comments);

function changed(answer: unknown, change: Change): unknown {
  if (isPage(answer)) {
    return { ...answer, comments: change(answer.comments) };
  }
  const { pages } = (answer ?? {}) as { pages?: unknown };
  return Array.isArray(pages) ? { ...(answer as object), pages: pages.map((page) => changed(page, change)) } : answer;
}

/**
 * Takes a comment out of what this phone has, the way the server will: with replies under it, it leaves an empty
 * place. Resolves how to put it back.
 */
export async function takeOut(client: Client, on: CommentedOn, comment: Comment): Promise<() => void> {
  const { uuid, parentCommentUuid } = comment;
  const queryKey = commentsKey(on);
  // An answer from before would bring it back.
  await client.cancelQueries({ queryKey });
  const before = client.getQueriesData<unknown>({ queryKey });
  const take: Change = (comments) =>
    comments.flatMap((each) => {
      if (each.uuid === uuid) {
        return each.replyCount > 0 ? [{ ...each, body: null, isDeleted: true }] : [];
      }
      return [each.uuid === parentCommentUuid ? { ...each, replyCount: Math.max(0, each.replyCount - 1) } : each];
    });
  for (const [key, answer] of before) {
    client.setQueryData(key, changed(answer, take));
  }
  return () => {
    for (const [key, answer] of before) {
      client.setQueryData(key, answer);
    }
  };
}

/** Shows a new comment before the lists have been asked for again. */
export function putIn(client: Client, on: CommentedOn, comment: Comment): void {
  const { parentCommentUuid } = comment;
  const add: Change = (comments) => [comment, ...comments.filter(({ uuid }) => uuid !== comment.uuid)];
  const list = parentCommentUuid ? repliesKey(on, parentCommentUuid) : threadKey(on);
  for (const [key, answer] of client.getQueriesData<unknown>({ queryKey: list })) {
    const { pages } = (answer ?? {}) as { pages?: readonly unknown[] };
    // The newest is on the first page.
    const next = pages
      ? { ...(answer as object), pages: pages.map((page, index) => (index === 0 ? changed(page, add) : page)) }
      : changed(answer, add);
    client.setQueryData(key, next);
  }
  if (parentCommentUuid) {
    const count: Change = (comments) =>
      comments.map((each) => (each.uuid === parentCommentUuid ? { ...each, replyCount: each.replyCount + 1 } : each));
    for (const [key, answer] of client.getQueriesData<unknown>({ queryKey: threadKey(on) })) {
      client.setQueryData(key, changed(answer, count));
    }
  }
}

/** What this phone has of the thread may not be how it is, so it is asked for again. */
export function refreshThread(client: Pick<QueryClient, 'invalidateQueries'>, on: CommentedOn): void {
  void client.invalidateQueries({ queryKey: commentsKey(on) });
  if (on.entityType === 'climb_video') {
    refreshVideoLists(client);
  }
}

/** A comment went, so everything that shows it or counts it is old. */
export function refreshAfterRemoval(client: QueryClient, on: CommentedOn): void {
  refreshThread(client, on);
  void client.invalidateQueries({ queryKey: ['activityFeed'] });
  void client.invalidateQueries({ queryKey: ['sessionGroupedFeed'] });
  if (on.entityType === 'tick') {
    patchTickSocial(client, on.entityId, { addedReplies: -1 });
  }
}
