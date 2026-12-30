import type { CrewFeedItem, SessionFeedItem, SessionFeedTickHighlight } from '@boardsesh/shared-schema';
import { type ListRenderItemInfo } from '@shopify/flash-list';
import { useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { NewClimbFeedCard } from '../../components/feed/NewClimbFeedCard';
import { useSessionWorkoutHeadlines } from '../../components/session/workout/use-session-workout-view';
import { SessionFeedCard } from '../../components/you/SessionFeedCard';
import { useFeedThread } from '../../components/you/use-feed-thread';
import { buildVoteSummaryMap, voteSummaryKey, type VoteSummary } from '../../lib/feed/vote-summary-map';
import { useBulkVoteSummaries } from '../../lib/graphql/hooks';
import { useTickListActivation } from '../../lib/playlists/use-tick-list-activation';
import { HomeStartupCommit } from '../../lib/profiling/HomeStartupCommit';
import { STARTUP_PROFILING_ENABLED } from '../../lib/profiling/startup-profile';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { navigateToSessionFeedItem } from '../../lib/session-feed-navigation';

// A session card shows one climb, so it plays from a list of just that one.
const NO_TICKS: SessionFeedTickHighlight[] = [];

type HomeFeedCardsOptions = {
  feedItems: CrewFeedItem[];
  sessionIdPages: readonly (readonly string[])[];
  isAuthenticated: boolean;
};

/** What the feed's rows need: votes, workout lines, the comment thread and a stable `renderItem`. */
export function useHomeFeedCards({ feedItems, sessionIdPages, isAuthenticated }: HomeFeedCardsOptions) {
  const { t: tSession } = useTranslation('session');
  const router = useRouter();
  const { openThread, threadSheet } = useFeedThread();
  const sessions = useMemo(
    () => feedItems.flatMap((item) => (item.__typename === 'CrewSessionItem' ? [item.session] : [])),
    [feedItems],
  );

  const sessionEntityIds = useMemo(
    () => sessions.filter((session) => session.socialEntityType === 'session').map((session) => session.socialEntityId),
    [sessions],
  );
  const tickEntityIds = useMemo(
    () => sessions.filter((session) => session.socialEntityType === 'tick').map((session) => session.socialEntityId),
    [sessions],
  );
  const sessionVoteSummaries = useBulkVoteSummaries(
    'session',
    sessionEntityIds,
    isAuthenticated && sessionEntityIds.length > 0,
  );
  const tickVoteSummaries = useBulkVoteSummaries('tick', tickEntityIds, isAuthenticated && tickEntityIds.length > 0);
  // Rebuild the vote map on each summary change, but reuse the prior value object
  // for any unchanged entity (see buildVoteSummaryMap). The `Map` reference still
  // changes each rebuild — that's what drives FlashList `extraData` — while the
  // stable inner objects let each `React.memo`'d card bail unless its vote moved.
  // `summaryMapRef` holds the last committed map so the rebuild can diff against
  // it; `renderItem` also reads it so it never has to depend on `summaryMap`.
  const summaryMapRef = useRef<Map<string, VoteSummary>>(new Map());
  const summaryMap = useMemo(
    () =>
      buildVoteSummaryMap(summaryMapRef.current, [
        ...(sessionVoteSummaries.data ?? []).map((summary) => ({
          entityType: 'session' as const,
          entityId: summary.entityId,
          upvotes: summary.upvotes,
          userVote: summary.userVote,
        })),
        ...(tickVoteSummaries.data ?? []).map((summary) => ({
          entityType: 'tick' as const,
          entityId: summary.entityId,
          upvotes: summary.upvotes,
          userVote: summary.userVote,
        })),
      ]),
    [sessionVoteSummaries.data, tickVoteSummaries.data],
  );
  // Point the ref at the freshly-built map before `renderItem` reads it below, so
  // the stable `renderItem` always closes over the current vote data.
  summaryMapRef.current = summaryMap;

  // Each session card's workout line (#6903): one headline request per loaded
  // feed page. Read through a ref like the vote map, so `renderItem` stays
  // stable; `listExtraData` below re-invokes it when a line arrives.
  const workoutHeadlines = useSessionWorkoutHeadlines(sessionIdPages);
  const workoutHeadlinesRef = useRef(workoutHeadlines);
  workoutHeadlinesRef.current = workoutHeadlines;
  const listExtraData = useMemo(() => ({ summaryMap, workoutHeadlines }), [summaryMap, workoutHeadlines]);

  const handleSessionPress = useCallback(
    (session: SessionFeedItem) => navigateToSessionFeedItem(router, session, '/home/session/[sessionId]'),
    [router],
  );

  // A session card's hardest send opens like a row of any list (issue #6665):
  // driving the wall (a swipe, Put on board or Always drive the wall) decides
  // whether it goes up, and it plays from a one-climb list of its own.
  const handleOpenClimb = useTickListActivation<SessionFeedTickHighlight>({
    sourceId: 'home-session-cards',
    label: tSession('playView.track.hardestSend'),
    rows: NO_TICKS,
  });

  // Read the map through `summaryMapRef` (not `summaryMap`) so this stays
  // referentially stable across vote/page updates — `extraData={listExtraData}` is
  // the single signal that re-invokes it. A churning `renderItem` would force
  // FlashList to re-render regardless of `extraData` (perf playbook rule 3).
  const renderItem = useCallback(
    ({ item, target }: ListRenderItemInfo<CrewFeedItem>) => (
      <View testID={target === 'Cell' ? 'home-feed-item' : undefined} collapsable={false}>
        {STARTUP_PROFILING_ENABLED && target === 'Cell' ? <HomeStartupCommit outcome="content" /> : null}
        {item.__typename === 'CrewClimbItem' || item.__typename === 'CrewClimbGroupItem' ? (
          <NewClimbFeedCard item={item} />
        ) : (
          <SessionFeedCard
            session={item.session}
            voteSummary={summaryMapRef.current.get(
              voteSummaryKey(item.session.socialEntityType, item.session.socialEntityId),
            )}
            onOpenComments={openThread}
            onPress={handleSessionPress}
            onOpenClimb={handleOpenClimb}
            workoutHeadline={workoutHeadlinesRef.current.get(item.session.sessionId)}
          />
        )}
      </View>
    ),
    [openThread, handleSessionPress, handleOpenClimb],
  );

  return { renderItem, listExtraData, threadSheet, sessionVoteSummaries, tickVoteSummaries };
}
