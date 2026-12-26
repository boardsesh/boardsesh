import type { QueryClient, QueryKey } from '@tanstack/react-query';
import type { Comment } from '@boardsesh/shared-schema';
import { placesOf } from '../climb-videos/one-conversation';
import { refreshVideoLists } from '../climb-videos/video-lists';
import type { CommentedOn } from './comment-requests';

// A log and its videos have the same comments, and this phone can have read them at either end. So what is written
// or read here goes for every place of the conversation. A list itself is always kept under the end it came from.

// Every query about the comments on one thing starts with this, so a block (`their-rows.ts`) and a new comment
// (`useAddComment`) reach them all.
const commentsKey = ({ entityType, entityId }: CommentedOn) => ['comments', entityType, entityId] as const;
/** In pages. The sheet for comments on everything else reads one list, under `commentsKey` itself. */
export const threadKey = (on: CommentedOn) => [...commentsKey(on), 'thread'] as const;
export const repliesKey = (on: CommentedOn, commentUuid: string) =>
  [...commentsKey(on), 'replies', commentUuid] as const;

type Client = Pick<QueryClient, 'cancelQueries' | 'getQueriesData' | 'setQueryData' | 'invalidateQueries'>;
type Page = { comments: readonly Comment[] };
type Change = (comments: readonly Comment[], page: number) => readonly Comment[];

const isPage = (value: unknown): value is Page =>
  typeof value === 'object' && value !== null && Array.isArray((value as Page).comments);

function changed(answer: unknown, change: Change, page = 0): unknown {
  if (isPage(answer)) {
    return { ...answer, comments: change(answer.comments, page) };
  }
  const { pages } = (answer ?? {}) as { pages?: unknown };
  return Array.isArray(pages)
    ? { ...(answer as object), pages: pages.map((each, index) => changed(each, change, index)) }
    : answer;
}

const listsIn = (answer: unknown): (readonly Comment[])[] => {
  if (isPage(answer)) {
    return [answer.comments];
  }
  const { pages } = (answer ?? {}) as { pages?: unknown };
  return Array.isArray(pages) ? pages.filter(isPage).map(({ comments }) => comments) : [];
};

/** Everything of this thread that the phone has, replies too. */
export const commentsHere = (client: Pick<QueryClient, 'getQueriesData'>, on: CommentedOn): readonly Comment[] =>
  placesOf(on)
    .flatMap((place) => client.getQueriesData<unknown>({ queryKey: commentsKey(place) }))
    .flatMap(([, answer]) => listsIn(answer).flat());

/** Whether the phone has the first of the comments, or of the replies to one. */
export const hasNewest = (
  client: Pick<QueryClient, 'getQueryData'>,
  on: CommentedOn,
  parentCommentUuid: string | null,
): boolean =>
  (parentCommentUuid ? [repliesKey(on, parentCommentUuid)] : [threadKey(on), commentsKey(on)]).some(
    (queryKey) => listsIn(client.getQueryData<unknown>(queryKey)).length > 0,
  );

/** `now` with the comment where it stood in `was`. */
function putBackIn(now: readonly Comment[], was: readonly Comment[], comment: Comment): readonly Comment[] {
  const { uuid, parentCommentUuid } = comment;
  const at = was.findIndex((each) => each.uuid === uuid);
  if (at < 0) {
    return now.map((each) => (each.uuid === parentCommentUuid ? { ...each, replyCount: each.replyCount + 1 } : each));
  }
  const emptied = now.find((each) => each.uuid === uuid);
  if (emptied) {
    return now.map((each) => (each === emptied ? { ...was[at], replyCount: emptied.replyCount } : each));
  }
  // Under the nearest of the ones it stood under that is still there.
  const above = new Set(was.slice(0, at).map((each) => each.uuid));
  const place = now.findLastIndex((each) => above.has(each.uuid)) + 1;
  return [...now.slice(0, place), was[at], ...now.slice(place)];
}

/**
 * Takes a comment out of what this phone has, the way the server will: with replies under it, it leaves an empty
 * place. Resolves how to put it back. That leaves alone what changed meanwhile, like another one that went.
 */
export async function takeOut(client: Client, on: CommentedOn, comment: Comment): Promise<() => void> {
  const { uuid, parentCommentUuid } = comment;
  const keys = placesOf(on).map(commentsKey);
  // An answer from before would bring it back.
  await Promise.all(keys.map((queryKey) => client.cancelQueries({ queryKey })));
  const before = keys.flatMap((queryKey) => client.getQueriesData<unknown>({ queryKey }));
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
      const was = listsIn(answer);
      client.setQueryData(key, (now: unknown) =>
        changed(now, (comments, page) => putBackIn(comments, was[page] ?? [], comment)),
      );
    }
  };
}

/** Shows a new comment before the lists have been asked for again. */
export function putIn(client: Client, on: CommentedOn, comment: Comment): void {
  const { parentCommentUuid } = comment;
  const add: Change = (comments) => [comment, ...comments.filter(({ uuid }) => uuid !== comment.uuid)];
  const places = placesOf(on);
  const listsOf = (keyOf: (place: CommentedOn) => QueryKey) =>
    places.flatMap((place) => client.getQueriesData<unknown>({ queryKey: keyOf(place) }));
  for (const [key, answer] of listsOf((place) =>
    parentCommentUuid ? repliesKey(place, parentCommentUuid) : threadKey(place),
  )) {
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
    for (const [key, answer] of listsOf(threadKey)) {
      client.setQueryData(key, changed(answer, count));
    }
  }
}

/** What this phone has of the thread may not be how it is, so it is asked for again. */
export function refreshThread(client: Pick<QueryClient, 'invalidateQueries'>, on: CommentedOn): void {
  const places = placesOf(on);
  for (const place of places) {
    void client.invalidateQueries({ queryKey: commentsKey(place) });
  }
  if (places.some(({ entityType }) => entityType === 'climb_video')) {
    refreshVideoLists(client);
  }
}

/**
 * Comments came or went, so everything that shows them is old. The number is `countComments`' to change. Without
 * `withThread` the comments themselves wait for a later one.
 */
export function refreshAfterComment(client: QueryClient, on: CommentedOn, withThread = true): void {
  if (withThread) {
    refreshThread(client, on);
  }
  void client.invalidateQueries({ queryKey: ['activityFeed'] });
  void client.invalidateQueries({ queryKey: ['sessionGroupedFeed'] });
}
