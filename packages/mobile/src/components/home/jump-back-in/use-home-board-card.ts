import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { findOnlyConnectedPeer } from '@boardsesh/queue-runtime';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { track } from '../../../lib/analytics';
import { useActivateBoard } from '../../../lib/boards/use-activate-board';
import { useBoardShortcutNavigation } from '../../../lib/boards/use-board-shortcut-navigation';
import { reportError } from '../../../lib/error-reporting';
import { useSessionSummary } from '../../../lib/graphql/hooks';
import { useHomeBoard } from '../../../lib/graphql/hooks/use-home-board';
import { hapticLight } from '../../../lib/haptics';
import { useQueueLiveStats, useQueueSessionControls } from '../../../providers/queue-provider';
import { useToast } from '../../../providers/toast-provider';
import type { HomeBoardCardViewProps } from './HomeBoardCardView';
import { homeBoardSummary, withKnownPlace, type HomeBoardCardState } from './home-board-card-model';

type HomeBoardCardModel = { board: UserBoard | null } & Omit<HomeBoardCardViewProps, 'thumbnail'>;

const stayHere = () => {};

/** The home board (`useHomeBoard`, which every board-bound section reads), the running session and the taps. */
export function useHomeBoardCard(): HomeBoardCardModel {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const { board: homeBoard, boards, isResolving } = useHomeBoard();
  const board = useMemo(() => homeBoard && withKnownPlace(homeBoard, boards), [homeBoard, boards]);
  const { boardQuery, openBoardSwitcher, retryBoard } = useBoardShortcutNavigation(
    '/(tabs)/home',
    // With a board on the card, a change comes back to it. The very first pick goes on to Climbs.
    board !== null,
  );
  const isActiveBoard = !!boardQuery.data;
  // The board they picked is stored but unreadable. One worked out from their boards could be
  // another, and Climb would save that over their pick, so the card asks for a retry instead.
  const hasFailed = boardQuery.isError && !isActiveBoard;

  const { sessionId, participantId } = useQueueSessionControls();
  const { liveStats, sessionUsers } = useQueueLiveStats();
  const { userId } = useStoredUserId(true);
  // The Session tab's own query key, so the two share one cached answer. The live count wins over it.
  const { data: sessionSummary } = useSessionSummary(sessionId);
  const liveSends = liveStats && liveStats.sessionId === sessionId ? liveStats.totalSends : null;
  const sends = liveSends ?? sessionSummary?.totalSends ?? null;
  const partnerName = userId
    ? (findOnlyConnectedPeer(sessionUsers, { participantId, userId })?.username ?? null)
    : null;
  const hasSession = sessionId !== null;

  const state = useMemo<HomeBoardCardState>(() => {
    if (hasFailed) {
      return { kind: 'failed' };
    }
    if (board) {
      return {
        kind: 'board',
        summary: homeBoardSummary(board),
        session: hasSession ? { sends, partnerName } : null,
      };
    }
    return { kind: isResolving ? 'loading' : 'noBoard' };
  }, [board, hasFailed, hasSession, isResolving, partnerName, sends]);

  // The home board can be worked out from the climber's boards before they picked one. Climbs and
  // the Session tab only know a picked board, so it is picked first. It is theirs already: nothing
  // to follow. The bind only answers through `onBound`, and the screen to open differs per tap.
  const didBind = useRef(false);
  const isBinding = useRef(false);
  const bindBoard = useActivateBoard({
    returnTo: '/(tabs)/home',
    navigate: stayHere,
    onBound: useCallback(async () => {
      didBind.current = true;
    }, []),
    writeFailure: 'rethrow',
    adopt: false,
    haptic: false,
    recognizesHeldBox: false,
  });
  const withPickedBoard = useCallback(
    async (go: (board: UserBoard) => void) => {
      // A second tap while the first is still saving would cancel it.
      if (!board || isBinding.current) {
        return;
      }
      if (!isActiveBoard) {
        isBinding.current = true;
        didBind.current = false;
        try {
          await bindBoard(board);
        } catch (error: unknown) {
          reportError(error);
        } finally {
          isBinding.current = false;
        }
        if (!didBind.current) {
          showToast(t('mobile.boardSwitchError'), 'error');
          return;
        }
      }
      go(board);
    },
    [bindBoard, board, isActiveBoard, showToast, t],
  );

  const onClimb = useCallback(
    () =>
      void withPickedBoard(({ boardType }) => {
        track(SHARED_EVENTS.HomeClimbTapped, { board_name: boardType, has_session: hasSession });
        router.navigate('/(tabs)/climbs');
      }),
    [hasSession, router, withPickedBoard],
  );

  // The board's name is a plain surface, which buzzes here. Buttons buzz themselves.
  const onSwitchBoard = useCallback(() => {
    hapticLight();
    openBoardSwitcher();
  }, [openBoardSwitcher]);

  // Building a workout and inviting the crew live on the Session tab.
  const onStartSession = useCallback(
    () =>
      void withPickedBoard(() => {
        track(SHARED_EVENTS.StartSessionPromptTapped, { surface: 'home_board_card', variant: 'home_board_card' });
        track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target: 'start' });
        router.navigate('/(tabs)/record');
      }),
    [router, withPickedBoard],
  );

  const onOpenSession = useCallback(() => {
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'jumpBackIn', target: 'open' });
    router.navigate('/(tabs)/record');
  }, [router]);

  return {
    board,
    state,
    onClimb,
    onSwitchBoard,
    onFindBoard: openBoardSwitcher,
    onStartSession,
    onOpenSession,
    onRetry: retryBoard,
  };
}
