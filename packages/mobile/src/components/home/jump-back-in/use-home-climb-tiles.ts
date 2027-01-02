import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { findOnlyConnectedPeer } from '@boardsesh/queue-runtime';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useIsOffline } from '../../../hooks/use-is-offline';
import { track } from '../../../lib/analytics';
import { useActivateBoard } from '../../../lib/boards/use-activate-board';
import { reportError } from '../../../lib/error-reporting';
import { actOnArrival } from '../../../lib/gym-arrival/arrival-actions';
import { useSessionSummary } from '../../../lib/graphql/hooks';
import { useFollowedLiveSessions } from '../../../lib/graphql/hooks/use-live-sessions';
import { useQueueLiveStats, useQueueSessionControls } from '../../../providers/queue-provider';
import { useToast } from '../../../providers/toast-provider';
import { useHomeArrival } from '../../gym-arrival/use-home-arrival';
import { useHomeBoardState } from '../board-pill/use-home-board-state';
import { climbingHere, type HomeClimbTilesState } from './home-climb-tiles-model';
import type { HomeClimbTilesViewProps } from './HomeClimbTilesView';

const stayHere = () => {};

/** The board you're on (`useHomeBoardState`, as the pill in the bar), the running session and the taps. */
export function useHomeClimbTiles(crewIsAsked: boolean): HomeClimbTilesViewProps {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const { status, board, isPicked, openBoardSwitcher, retryBoard } = useHomeBoardState();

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

  // Only looks at what the crew rings asked for. Without them, or without a signal, that would be old news.
  const { data: liveSessions } = useFollowedLiveSessions(false);
  const isOffline = useIsOffline();
  const showsHere = crewIsAsked && !isOffline && !hasSession;
  const hereCount = useMemo(
    () => (showsHere && board && liveSessions ? climbingHere(liveSessions, board.uuid) : 0),
    [showsHere, board, liveSessions],
  );

  const state = useMemo<HomeClimbTilesState>(
    () =>
      status === 'board'
        ? { kind: 'board', session: hasSession ? { sends, partnerName } : null, climbingHere: hereCount }
        : { kind: status },
    [status, hasSession, partnerName, sends, hereCount],
  );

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
    isPick: false,
    haptic: false,
    recognizesHeldBox: false,
  });
  const withPickedBoard = useCallback(
    async (go: (board: UserBoard) => void) => {
      // A second tap while the first is still saving would cancel it.
      if (!board || isBinding.current) {
        return;
      }
      if (!isPicked) {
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
    [bindBoard, board, isPicked, showToast, t],
  );

  const openClimbs = useCallback(
    ({ boardType }: UserBoard) => {
      track(SHARED_EVENTS.HomeClimbTapped, { board_name: boardType, has_session: hasSession });
      router.navigate('/(tabs)/climbs');
    },
    [hasSession, router],
  );
  // At another gym (docs/product/gym-arrival.md) the board changes first, so the old one's climbs never show.
  const isActing = useRef(false);
  const onClimb = useCallback(() => {
    if (isActing.current) {
      return;
    }
    const acting = actOnArrival('home');
    if (acting === null) {
      void withPickedBoard(openClimbs);
      return;
    }
    isActing.current = true;
    void acting
      .then((acted) => {
        if (acted.kind === 'switched') {
          openClimbs(acted.board);
        } else if (acted.kind === 'nothing') {
          void withPickedBoard(openClimbs);
        }
      })
      .finally(() => {
        isActing.current = false;
      });
  }, [openClimbs, withPickedBoard]);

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
    state,
    onClimb,
    onFindBoard: openBoardSwitcher,
    onStartSession,
    onOpenSession,
    onRetry: retryBoard,
    isClimbTonal: useHomeArrival() !== null,
  };
}
