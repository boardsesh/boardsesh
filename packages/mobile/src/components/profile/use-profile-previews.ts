import type { LocalCalendar } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import { useSessionGroupedFeed, useUserAscentsFeed } from '../../lib/graphql/hooks/use-you-data';
import { SESSIONS_PREVIEW_ROWS, toLogbookPreview, toSessionsPreview } from '../../lib/profile-summary/previews';

/**
 * The Logbook and Sessions cards: one page of the feeds the full screens read,
 * sliced to three rows. A hidden card asks for nothing.
 */
export function useProfilePreviews({
  userId,
  calendar,
  logbookShown,
  sessionsShown,
}: {
  userId: string | undefined;
  calendar: LocalCalendar;
  logbookShown: boolean;
  sessionsShown: boolean;
}) {
  const logbookFeed = useUserAscentsFeed(userId, undefined, { enabled: logbookShown });
  const sessionsInput = useMemo(() => ({ userId, limit: SESSIONS_PREVIEW_ROWS }), [userId]);
  const sessionsFeed = useSessionGroupedFeed(sessionsInput, !!userId && sessionsShown);

  const firstTicks = logbookFeed.data?.pages[0]?.userAscentsFeed.items;
  const firstSessions = sessionsFeed.data?.pages[0]?.sessionGroupedFeed.sessions;
  const logbook = useMemo(() => toLogbookPreview(firstTicks ?? [], calendar), [firstTicks, calendar]);
  const sessions = useMemo(() => toSessionsPreview(firstSessions ?? [], calendar), [firstSessions, calendar]);
  const refetchLogbook = logbookFeed.refetch;
  const refetchSessions = sessionsFeed.refetch;
  const refetch = useCallback(() => {
    if (logbookShown) {
      void refetchLogbook();
    }
    if (sessionsShown) {
      void refetchSessions();
    }
  }, [logbookShown, sessionsShown, refetchLogbook, refetchSessions]);
  return { logbook, sessions, refetch };
}
