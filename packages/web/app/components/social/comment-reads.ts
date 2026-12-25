import { useCallback, useRef, useState } from 'react';
import type { Comment, CommentConnection, SocialEntityType, SortMode } from '@boardsesh/shared-schema';
import {
  GET_COMMENTS,
  type GetCommentsQueryVariables,
  type GetCommentsQueryResponse,
} from '@boardsesh/graphql/operations';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

export const PAGE_SIZE = 20;
export const REPLY_PAGE_SIZE = 50;
/** The most the server gives in one read (`CommentsInputSchema`). */
const MAX_PART_SIZE = 100;

/** `came` until the next one is asked for. A page that could not be read is `idle` again. */
export type NextPage = 'idle' | 'loading' | 'came';

/** The comments on the page, and what is known about them. */
type ShownList = CommentConnection & {
  /** How many were asked for: one page, and one more each time the reader got the next. */
  size: number;
  shownOrder: SortMode | null;
  nextPage: NextPage;
  /** The order of the newest read, once that has ended. */
  settledOrder: SortMode | null;
};

const NOTHING_SHOWN: ShownList = {
  comments: [],
  totalCount: 0,
  hasMore: false,
  size: 0,
  shownOrder: null,
  nextPage: 'idle',
  settledOrder: null,
};

type ReadPart = (offset: number, limit: number) => Promise<CommentConnection>;

/**
 * The first `size` comments. When one comes in on top between two parts, the second
 * part begins with a comment of the first. The map holds that one once.
 */
export async function readFromTop(size: number, readPart: ReadPart): Promise<CommentConnection> {
  const rows = new Map<string, Comment>();
  let offset = 0;
  let part: CommentConnection;
  do {
    part = await readPart(offset, Math.min(size - offset, MAX_PART_SIZE));
    part.comments.forEach((comment) => rows.set(comment.uuid, comment));
    offset += MAX_PART_SIZE;
  } while (part.hasMore && offset < size);
  return { ...part, comments: [...rows.values()] };
}

type CommentPagesInput = {
  entityType: SocialEntityType;
  entityId: string;
  /** Set for the replies under a comment, left out for the comments themselves. */
  parentCommentUuid?: string;
  sortBy: SortMode;
  token: string | null;
  pageSize: number;
};

/**
 * The comments of one thread, or the replies under one comment, as far as the reader has
 * asked for them. `read` is the refresh, and `loadMore` brings the next page.
 *
 * - Every read starts at the top and brings the whole list, so no comment shows twice and
 *   none is skipped when others come and go in between.
 * - Only the newest read counts, unless nothing is on the page yet. One that starts while
 *   the next page is on its way asks for that page too.
 * - A row somebody is writing a reply or an edit in is never taken away. When the answer
 *   doesn't have it, because it is on the next page now or deleted, it goes last.
 */
export function useCommentPages({
  entityType,
  entityId,
  parentCommentUuid,
  sortBy,
  token,
  pageSize,
}: CommentPagesInput) {
  const [list, setList] = useState(NOTHING_SHOWN);
  // The list as it is now, for a read that starts before the last change is rendered.
  const listRef = useRef(list);
  const newestReadRef = useRef(Promise.resolve());
  /** Goes on the element around the rows. A row with a form in it is one somebody is writing in. */
  const rowsRef = useRef<HTMLDivElement>(null);

  const show = useCallback((change: Partial<ShownList>) => {
    listRef.current = { ...listRef.current, ...change };
    setList(listRef.current);
  }, []);

  /** Ends when the newest read ends: also for one that a newer read has overtaken. */
  const read = useCallback(() => {
    const { shownOrder, size: shownSize, nextPage } = listRef.current;
    const bringsPage = nextPage === 'loading';
    // Another order starts at one page.
    const size = (shownOrder === sortBy ? shownSize : pageSize) + (bringsPage ? pageSize : 0);
    show({ settledOrder: null });
    const thisRead: Promise<void> = readFromTop(size, async (offset, limit) => {
      const client = createGraphQLHttpClient(token);
      const response = await client.request<GetCommentsQueryResponse, GetCommentsQueryVariables>(GET_COMMENTS, {
        input: { entityType, entityId, parentCommentUuid, sortBy, limit, offset },
      });
      return response.comments;
    }).then(
      (answer) => {
        if (newestReadRef.current !== thisRead) {
          // Nothing has been put on the page so far, not by the climber either: better this one than none.
          // Not the length: a list the climber or a newer answer has emptied is empty too.
          if (listRef.current.comments === NOTHING_SHOWN.comments) {
            show({ ...answer, size, shownOrder: sortBy });
          }
          return newestReadRef.current;
        }
        const answered = new Set(answer.comments.map(({ uuid }) => uuid));
        const openRows = listRef.current.comments.filter(
          ({ uuid }) => !answered.has(uuid) && rowsRef.current?.querySelector(`[data-comment="${uuid}"] textarea`),
        );
        show({
          ...answer,
          comments: [...answer.comments, ...openRows],
          size,
          shownOrder: sortBy,
          nextPage: bringsPage ? 'came' : nextPage,
          settledOrder: sortBy,
        });
      },
      (error: unknown) => {
        if (newestReadRef.current !== thisRead) {
          return newestReadRef.current;
        }
        show({ nextPage: 'idle', settledOrder: sortBy });
        throw error;
      },
    );
    newestReadRef.current = thisRead;
    return thisRead;
  }, [entityType, entityId, parentCommentUuid, sortBy, token, pageSize, show]);

  /** One page more. Rejects when it could not be read, and can then be called again. */
  const loadMore = useCallback(async () => {
    if (listRef.current.nextPage !== 'loading') {
      show({ nextPage: 'loading' });
      await read();
    }
  }, [read, show]);

  /** Shows at once what the climber did. A read has to follow, or an older answer undoes it. */
  const change = useCallback(
    (changeRows: (rows: Comment[]) => Comment[]) => {
      const { comments: before, totalCount } = listRef.current;
      const comments = changeRows(before);
      show({ comments, totalCount: totalCount + comments.length - before.length });
    },
    [show],
  );

  /** Call `read` after it. */
  const addComment = useCallback(
    (sent: Comment) => change((rows) => [sent, ...rows.filter((row) => row.uuid !== sent.uuid)]),
    [change],
  );

  // A save or a delete can end after the climber picked another order. It reads the one that is pressed then.
  const readRef = useRef(read);
  readRef.current = read;

  const updateComment = useCallback(
    (updated: Comment) => {
      change((rows) => rows.map((row) => (row.uuid === updated.uuid ? updated : row)));
      readRef.current().catch(() => undefined);
    },
    [change],
  );

  const removeComment = useCallback(
    (uuid: string) => {
      change((rows) => rows.filter((row) => row.uuid !== uuid));
      readRef.current().catch(() => undefined);
    },
    [change],
  );

  return {
    ...list,
    /** Until the newest read of this order has ended. */
    isLoading: list.settledOrder !== sortBy,
    rowsRef,
    read,
    loadMore,
    addComment,
    updateComment,
    removeComment,
  };
}
