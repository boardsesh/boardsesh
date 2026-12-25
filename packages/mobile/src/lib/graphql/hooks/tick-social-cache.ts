import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { LogbookEntry } from '@boardsesh/board-react';
import { CLIMB_LOGS_QUERY_KEY } from '../query-keys';
import { patchQueries } from './patch-query-data';
import type { ClimbLogsPage } from './use-climb-logs';

const LOGBOOK_ROOT = ['logbook'];

export type TickSocialPatch = {
  upvotes?: number;
  downvotes?: number;
  userVote?: number;
  /** Added to the count on record, for a reply that just landed. Less than 0 for replies that just went. */
  addedReplies?: number;
};

/** The counts a log carries, on a row of either list. */
type SocialCounts = {
  upvotes?: number;
  downvotes?: number;
  userVote?: number | null;
  commentCount?: number;
};
type CountsPatch = (row: SocialCounts) => SocialCounts;

function isInfinite(value: unknown): value is InfiniteData<ClimbLogsPage, string | null> {
  return typeof value === 'object' && value !== null && 'pages' in value;
}

/** The same array when it does not hold the log. */
function patchRows<TRow extends { uuid: string }>(rows: TRow[], tickUuid: string, counts: CountsPatch): TRow[] {
  if (!rows.some((row) => row?.uuid === tickUuid)) {
    return rows;
  }
  return rows.map((row) => (row?.uuid === tickUuid ? { ...row, ...counts(row as SocialCounts) } : row));
}

function patchPage(page: ClimbLogsPage, tickUuid: string, counts: CountsPatch): ClimbLogsPage {
  const items = patchRows(page.items, tickUuid, counts);
  return items === page.items ? page : { ...page, items };
}

function patchClimbLogs(cached: unknown, tickUuid: string, counts: CountsPatch): unknown {
  if (!isInfinite(cached)) {
    return patchPage(cached as ClimbLogsPage, tickUuid, counts);
  }
  const pages = cached.pages.map((page) => patchPage(page, tickUuid, counts));
  return pages.every((page, index) => page === cached.pages[index]) ? cached : { ...cached, pages };
}

/** Every copy of the log the phone holds, in any list. */
function cachedCopies(queryClient: QueryClient, tickUuid: string): SocialCounts[] {
  const lists: Array<ReadonlyArray<{ uuid: string }>> = [];
  for (const [, cached] of queryClient.getQueriesData<unknown>({ queryKey: [CLIMB_LOGS_QUERY_KEY] })) {
    if (cached) {
      lists.push(...(isInfinite(cached) ? cached.pages : [cached as ClimbLogsPage]).map((page) => page.items));
    }
  }
  for (const [, cached] of queryClient.getQueriesData<unknown>({ queryKey: LOGBOOK_ROOT })) {
    // The logbook root holds coverage sets as well as rows.
    if (Array.isArray(cached)) {
      lists.push(cached as LogbookEntry[]);
    }
  }
  return lists.flat().filter((row) => row?.uuid === tickUuid) as SocialCounts[];
}

/**
 * Write a like or a reply on a log into every list that shows that log: the
 * Climbers card, the Everyone list at each filter, "Climb like you", and the
 * viewer's own logbook rows. One log can be on screen in three of those at once,
 * and refetching them all would put rows back in motion under the climber's
 * thumb.
 *
 * Only a list that holds the log is written to, and it stays as old as it was.
 * A request already on its way, be it a first load, a refetch or the next page,
 * is neither called off nor sent again. Its answer may have been read before the
 * tap, so the change goes into that answer too when it lands.
 */
export function patchTickSocial(queryClient: QueryClient, tickUuid: string, patch: TickSocialPatch): void {
  const { upvotes, downvotes, userVote, addedReplies } = patch;
  const replyCounts = addedReplies === undefined ? [] : cachedCopies(queryClient, tickUuid);
  const change = addedReplies ?? 0;
  const replies = replyCounts.length
    ? Math.max(0, Math.max(...replyCounts.map((row) => row.commentCount ?? 0)) + change)
    : null;
  // A floor, not an addition: an answer on its way may count this reply already. Or a ceiling, once one went.
  const bound = change < 0 ? Math.min : Math.max;
  const shared: CountsPatch = (row) => ({
    ...(upvotes === undefined ? {} : { upvotes }),
    ...(replies === null ? {} : { commentCount: bound(row.commentCount ?? 0, replies) }),
  });

  patchQueries(queryClient, [CLIMB_LOGS_QUERY_KEY], (cached) =>
    patchClimbLogs(cached, tickUuid, (row) =>
      // No count on record means the server does not serve one: leave the row as it is.
      row.upvotes === undefined ? {} : { ...shared(row), ...(userVote === undefined ? {} : { userVote }) },
    ),
  );
  patchQueries(queryClient, LOGBOOK_ROOT, (cached) =>
    Array.isArray(cached)
      ? patchRows(cached as LogbookEntry[], tickUuid, (row) => ({
          ...shared(row),
          ...(downvotes === undefined ? {} : { downvotes }),
        }))
      : cached,
  );
}
