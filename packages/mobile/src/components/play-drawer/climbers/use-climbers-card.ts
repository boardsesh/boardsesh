import { useCallback, useMemo } from 'react';
import { flattenClimbLogPages, useClimbLogs, useLikeMeClimbLogs } from '../../../lib/graphql/hooks/use-climb-logs';
import { readGraphqlRateLimit } from '../../../lib/graphql/extract-error-message';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import {
  offlineReasonFor,
  useOfflineQueryState,
  type OfflineQueryReason,
} from '../../../hooks/use-offline-query-state';
import { useConnectivity } from '../../../lib/connectivity/use-connectivity';
import {
  countOtherClimbers,
  indexSharedSends,
  planClimbersCard,
  type ClimberLog,
  type ClimbersCardPlan,
} from './climber-log-model';
import { useFollowedUserIds } from './use-followed-user-ids';

const NO_LOGS: readonly ClimberLog[] = [];

export type ClimbersCardState =
  | { status: 'loading' }
  | { status: 'blocked'; reason: OfflineQueryReason; retry: () => void; retryAfterSeconds?: number }
  /** Signed in with no account id to ask as: nothing honest to show. */
  | { status: 'unavailable' }
  | { status: 'ready'; plan: ClimbersCardPlan; count: number | null };

/**
 * What the Climbers card shows. Three reads, sent together once the climb has
 * settled: the newest logs (which also carry the climber count), the newest logs
 * with a note, and the climbers who share sends with the viewer. Only the first
 * can block the card. Without the second, the notes on the first page stand in;
 * without the third, "Climb like you" is not there.
 */
export function useClimbersCard({
  climbUuid,
  boardName,
  isAuthenticated,
  viewerHasLogged,
  settled,
}: {
  climbUuid: string;
  boardName: string;
  isAuthenticated: boolean;
  viewerHasLogged: boolean;
  settled: boolean;
}): ClimbersCardState {
  const { userId, isLoading: viewerIdLoading } = useStoredUserId(isAuthenticated);
  const viewerId = isAuthenticated ? userId : undefined;
  const reading = { boardName, climbUuid, sendsOnly: false, isAuthenticated, enabled: settled };
  const everyone = useClimbLogs({ ...reading, withNotes: false });
  const noted = useClimbLogs({ ...reading, withNotes: true });
  const likeMe = useLikeMeClimbLogs({ ...reading, withNotes: false });
  const { userIds: followedUserIds } = useFollowedUserIds(isAuthenticated && settled);

  const offline = useOfflineQueryState(everyone);
  const connectivity = useConnectivity();
  // Who may see a spray wall's logs is decided on every request, so rows from an
  // earlier one are not shown when nobody can be asked.
  const withheld = offline.isOffline && boardName === 'spray';

  const { refetch: refetchEveryone } = everyone;
  const { refetch: refetchNoted } = noted;
  const retry = useCallback(() => {
    void refetchEveryone();
    void refetchNoted();
  }, [refetchEveryone, refetchNoted]);

  // An answer kept from a server that had no logs to give says nothing about the
  // climb. The section goes away while that server is the one the app talks to.
  const unanswered = withheld || everyone.data?.pages[0]?.unsupported === true;
  const everyonePages = unanswered ? undefined : everyone.data?.pages;
  // The card holds its placeholder until both reads have answered, so it settles
  // once. A failed or paused notes read counts as an answer.
  const notesAnswered = noted.data !== undefined || noted.isError || noted.fetchStatus === 'paused';
  const notedPages = noted.data?.pages;
  const likeMeLogs = likeMe.data?.items;

  const plan = useMemo(() => {
    if (!everyonePages) {
      return null;
    }
    const newest = flattenClimbLogPages(everyonePages);
    return planClimbersCard({
      everyone: newest,
      withNotes: notedPages ? flattenClimbLogPages(notedPages) : newest,
      likeMe: likeMeLogs ?? NO_LOGS,
      viewerId,
      viewerHasLogged,
      context: { boardName, followedUserIds, sharedSendsByUser: indexSharedSends(likeMeLogs) },
    });
  }, [everyonePages, notedPages, likeMeLogs, viewerId, viewerHasLogged, boardName, followedUserIds]);
  const count = countOtherClimbers(everyonePages?.[0], viewerId);

  if (withheld) {
    return { status: 'blocked', reason: offlineReasonFor(connectivity.reason), retry };
  }
  if (!plan) {
    if (offline.isBlocked && offline.reason) {
      const retryAfterSeconds = readGraphqlRateLimit(everyone.error)?.retryAfterSeconds ?? undefined;
      return { status: 'blocked', reason: offline.reason, retry, retryAfterSeconds };
    }
    return isAuthenticated && !viewerId && !viewerIdLoading ? { status: 'unavailable' } : { status: 'loading' };
  }
  return notesAnswered ? { status: 'ready', plan, count } : { status: 'loading' };
}
