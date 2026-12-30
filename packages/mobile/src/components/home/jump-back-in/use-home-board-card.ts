import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { track } from '../../../lib/analytics';
import { useActivateBoard } from '../../../lib/boards/use-activate-board';
import { useBoardShortcutNavigation } from '../../../lib/boards/use-board-shortcut-navigation';
import { useSessionSummary } from '../../../lib/graphql/hooks';
import { useHomeBoard } from '../../../lib/graphql/hooks/use-home-board';
import { hapticLight } from '../../../lib/haptics';
import { useQueueLiveStats, useQueueSessionId } from '../../../providers/queue-provider';
import type { HomeBoardCardViewProps } from './HomeBoardCardView';
import { homeBoardSummary, sessionPartnerName, type HomeBoardCardState } from './home-board-card-model';

type HomeBoardCardModel = { board: UserBoard | null } & Omit<HomeBoardCardViewProps, 'thumbnail'>;

/** The home board (`useHomeBoard`, which every board-bound section reads), the running session and the taps. */
export function useHomeBoardCard(): HomeBoardCardModel {
  const router = useRouter();
  const { board, isResolving } = useHomeBoard();
  const { boardQuery, browseClimbs, openBoardSwitcher, retryBoard } = useBoardShortcutNavigation(
    '/(tabs)/home',
    // With a board on the card, a change comes back to it. The very first pick goes on to Climbs.
    board !== null,
  );
  const isActiveBoard = !!boardQuery.data;
  const hasFailed = boardQuery.isError;

  const { sessionId } = useQueueSessionId();
  const { liveStats, sessionUsers } = useQueueLiveStats();
  const { userId } = useStoredUserId(true);
  // The Session tab's own query key, so the two share one cached answer. The live count wins over it.
  const { data: sessionSummary } = useSessionSummary(sessionId);
  const liveSends = liveStats && liveStats.sessionId === sessionId ? liveStats.totalSends : null;
  const sends = liveSends ?? sessionSummary?.totalSends ?? null;
  const partnerName = sessionPartnerName(sessionUsers, userId);
  const hasSession = sessionId !== null;

  const state = useMemo<HomeBoardCardState>(() => {
    if (board) {
      return {
        kind: 'board',
        summary: homeBoardSummary(board),
        session: hasSession ? { sends, partnerName } : null,
      };
    }
    if (hasFailed) {
      return { kind: 'failed' };
    }
    return { kind: isResolving ? 'loading' : 'noBoard' };
  }, [board, hasFailed, hasSession, isResolving, partnerName, sends]);

  const openClimbs = useCallback(() => router.navigate('/(tabs)/climbs'), [router]);
  // The home board can be worked out from the climber's boards before they picked one. Climbs
  // only knows a picked board, so Climb picks it first. It is theirs already: nothing to follow.
  const activateBoard = useActivateBoard({
    returnTo: '/(tabs)/climbs',
    navigate: openClimbs,
    adopt: false,
    haptic: false,
    recognizesHeldBox: false,
  });
  const onClimb = useCallback(() => {
    if (!board) {
      return;
    }
    hapticLight();
    track(SHARED_EVENTS.HomeClimbTapped, { board_name: board.boardType, has_session: hasSession });
    if (isActiveBoard) {
      browseClimbs();
    } else {
      void activateBoard(board);
    }
  }, [activateBoard, board, browseClimbs, hasSession, isActiveBoard]);

  const onSwitchBoard = useCallback(() => {
    hapticLight();
    openBoardSwitcher();
  }, [openBoardSwitcher]);

  // Building a workout and inviting the crew live on the Session tab.
  const onStartSession = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.StartSessionPromptTapped, { surface: 'home_board_card', variant: 'home_board_card' });
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target: 'start' });
    router.navigate('/(tabs)/record');
  }, [router]);

  return { board, state, onClimb, onSwitchBoard, onFindBoard: onSwitchBoard, onStartSession, onRetry: retryBoard };
}
