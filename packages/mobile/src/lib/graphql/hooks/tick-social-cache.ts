import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { LogbookEntry } from '@boardsesh/board-react';
import { CLIMB_LOGS_QUERY_KEY } from '../query-keys';
import type { ClimbLogsPage } from './use-climb-logs';

export type TickSocialPatch = {
  upvotes?: number;
  downvotes?: number;
  userVote?: number;
  /** Added to the count on record, for a reply that just landed. */
  addedReplies?: number;
};

type SocialCounts = { upvotes?: number; downvotes?: number; userVote?: number; commentCount?: number };

function patchCounts<TRow extends SocialCounts>(row: TRow, patch: TickSocialPatch): TRow {
  return {
    ...row,
    ...(patch.upvotes === undefined ? {} : { upvotes: patch.upvotes }),
    ...(patch.addedReplies === undefined ? {} : { commentCount: (row.commentCount ?? 0) + patch.addedReplies }),
  };
}

function patchPage(page: ClimbLogsPage, tickUuid: string, patch: TickSocialPatch): ClimbLogsPage {
  if (!page.items.some((log) => log.uuid === tickUuid)) {
    return page;
  }
  return {
    ...page,
    items: page.items.map((log) =>
      // No count on record means the server does not serve one: leave the row as it is.
      log.uuid === tickUuid && log.upvotes !== undefined
        ? { ...patchCounts(log, patch), ...(patch.userVote === undefined ? {} : { userVote: patch.userVote }) }
        : log,
    ),
  };
}

function isInfinite(value: unknown): value is InfiniteData<ClimbLogsPage, string | null> {
  return typeof value === 'object' && value !== null && 'pages' in value;
}

/**
 * Write a like or a reply on a log into every list that shows that log: the
 * Climbers card, the Everyone list at each filter, "Climb like you", and the
 * viewer's own logbook rows. One log can be on screen in three of those at once,
 * and refetching them all would put rows back in motion under the climber's
 * thumb.
 *
 * A `climbLogs` request already on its way was answered before the tap, so it is
 * asked for again rather than left to overwrite the new count.
 */
export function patchTickSocial(queryClient: QueryClient, tickUuid: string, patch: TickSocialPatch): void {
  queryClient.setQueriesData<ClimbLogsPage | InfiniteData<ClimbLogsPage, string | null>>(
    { queryKey: [CLIMB_LOGS_QUERY_KEY] },
    (cached) => {
      if (!cached) {
        return cached;
      }
      return isInfinite(cached)
        ? { ...cached, pages: cached.pages.map((page) => patchPage(page, tickUuid, patch)) }
        : patchPage(cached, tickUuid, patch);
    },
  );
  void queryClient.invalidateQueries({
    queryKey: [CLIMB_LOGS_QUERY_KEY],
    predicate: (query) => query.state.fetchStatus !== 'idle',
  });

  for (const [queryKey, cached] of queryClient.getQueriesData<unknown>({ queryKey: ['logbook'] })) {
    // The logbook root holds coverage sets as well as rows.
    if (!Array.isArray(cached)) {
      continue;
    }
    const entries = cached as LogbookEntry[];
    if (!entries.some((entry) => entry?.uuid === tickUuid)) {
      continue;
    }
    queryClient.setQueryData<LogbookEntry[]>(
      queryKey,
      entries.map((entry) =>
        entry.uuid === tickUuid
          ? {
              ...patchCounts(entry, patch),
              ...(patch.downvotes === undefined ? {} : { downvotes: patch.downvotes }),
            }
          : entry,
      ),
      // The rows are as old as they were: a patch must not make them look freshly read.
      { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
    );
  }
}
