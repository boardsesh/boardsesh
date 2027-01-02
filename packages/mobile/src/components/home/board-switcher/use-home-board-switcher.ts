import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { gymArrivalDismissed, gymArrivalSwitched } from '@boardsesh/analytics';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useIsBoardConfigVisible } from '../../../hooks/use-board-visibility';
import { track } from '../../../lib/analytics';
import { deriveLocalOnly, pickerNoticeKey, type PickerNoticeKey } from '../../../lib/boards/local-only';
import { useBoardShortcutNavigation } from '../../../lib/boards/use-board-shortcut-navigation';
import { useSwitchBoard } from '../../../lib/boards/use-switch-board';
import { useConnectivity } from '../../../lib/connectivity/use-connectivity';
import { useGymBoards } from '../../../lib/graphql/hooks/use-gym-boards';
import { useMyBoards } from '../../../lib/graphql/hooks/use-my-boards';
import { dismissArrival, noteExplicitBoardPick } from '../../../lib/gym-arrival/arrival-store';
import { hapticSelection } from '../../../lib/haptics';
import { openSignIn } from '../../../lib/routing/open-sign-in';
import { useDownloadedScopeKeys } from '../../../offline/use-downloaded-scope-keys';
import { useAuth } from '../../../providers/auth-provider';
import { useOptionalBluetoothContext } from '../../../providers/bluetooth-provider';
import { useQueueSessionControls } from '../../../providers/queue-provider';
import { useToast } from '../../../providers/toast-provider';
import { useOfflineBoards } from '../../../settings/offline-boards';
import { offlineBoardRows } from '../../board-discovery/offline-board-items';
import {
  closeHomeBoardSwitcher,
  getHomeBoardSwitcher,
  settleHomeBoardSwitcher,
  type SwitcherQuestion,
} from './home-board-switcher-store';
import { homeSwitcherBoards } from './home-switcher-boards';
import { useRememberedAngles } from './use-remembered-angles';

/** What the sheet says under the boards, when they are not all of it. */
export type SwitcherNote =
  | { kind: 'signedOut' | 'failed' | 'offline' | 'onlyOne' }
  /** The boards above are the ones on this phone. */
  | { kind: 'downloaded'; notice: PickerNoticeKey };

const NO_BOARDS: readonly UserBoard[] = [];

/** The climber's own boards, or the ones on this phone when the list can't be had. */
function useOwnBoards() {
  const { isAuthenticated } = useAuth();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const { data, isLoading, isError, isFetching, refetch } = useMyBoards(undefined, { enabled: isAuthenticated });
  const { effectiveOffline, reason } = useConnectivity();
  const downloadedCards = useOfflineBoards();
  const { data: downloadedScopeKeys } = useDownloadedScopeKeys();
  const isLocalOnly =
    isAuthenticated && deriveLocalOnly({ effectiveOffline, isError, myBoardsCount: data?.boards.length ?? 0 });
  const readsPhone = isLocalOnly && !data;
  const hasFailed = isError && !data && !effectiveOffline;

  const boards = useMemo(() => {
    const listed = readsPhone
      ? offlineBoardRows({
          cards: downloadedCards,
          cachedMyBoards: NO_BOARDS,
          activeBoard: null,
          downloadedScopeKeys: downloadedScopeKeys ?? [],
        })
      : (data?.boards ?? NO_BOARDS);
    return listed.filter((board) => isBoardConfigVisible(board));
  }, [readsPhone, downloadedCards, downloadedScopeKeys, data?.boards, isBoardConfigVisible]);

  return {
    boards,
    isLoading: isAuthenticated && ((isLoading && !readsPhone) || (hasFailed && isFetching)),
    isLocalOnly,
    isSignedOut: !isAuthenticated,
    hasFailed,
    /** Only boards on this phone are listed. */
    readsPhone,
    notice: pickerNoticeKey({ reason, isError }),
    refetch,
  };
}

/**
 * The boards in the sheet under Home's pill, and what each tap does. With a `question` the climber was on the
 * way to Climbs, so a pick goes on there, and closing the sheet without one is a no for the visit.
 */
export function useHomeBoardSwitcher(anchor: UserBoard, question: SwitcherQuestion | null = null) {
  const router = useRouter();
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { boardQuery, openBoardSwitcher: openPicker } = useBoardShortcutNavigation(
    question ? '/(tabs)/climbs' : '/(tabs)/home',
    true,
  );
  const pickedBoard = boardQuery.data ?? null;
  const own = useOwnBoards();
  const rememberedAngles = useRememberedAngles();
  const { sessionId } = useQueueSessionControls();
  const bluetooth = useOptionalBluetoothContext();

  // A cold start can read a trimmed copy of the board, without its gym.
  const anchorGymUuid = anchor.gymUuid ?? own.boards.find(({ uuid }) => uuid === anchor.uuid)?.gymUuid ?? null;
  const found = question?.arrival ?? null;
  const gymUuid = found ? found.place.gymUuid : anchorGymUuid;
  const { data: gymBoards, isLoading: isGymLoading } = useGymBoards(gymUuid);

  // Home can work the board out before they picked one. Then it is the one they're on, and a tap picks it.
  const currentUuid = pickedBoard?.uuid ?? anchor.uuid;
  const currentAngle = (pickedBoard ?? anchor).angle;
  const boards = useMemo(
    () =>
      homeSwitcherBoards({
        anchor,
        currentUuid,
        currentAngle,
        gymBoards,
        isGymLoading,
        ownBoards: own.boards,
        rememberedAngles,
        matches: found && { gymName: found.place.gymName, boards: found.boards },
      }),
    [anchor, currentUuid, currentAngle, gymBoards, isGymLoading, own.boards, rememberedAngles, found],
  );

  const resolveNote = (): SwitcherNote | null => {
    if (own.isSignedOut) {
      return { kind: 'signedOut' };
    }
    if (own.hasFailed) {
      return own.isLoading ? null : { kind: 'failed' };
    }
    if (own.readsPhone) {
      return own.boards.length > 0 ? { kind: 'downloaded', notice: own.notice } : { kind: 'offline' };
    }
    return !own.isLoading && !boards.gym && boards.own.length === 1 ? { kind: 'onlyOne' } : null;
  };

  const [failedBoardName, setFailedBoardName] = useState<string | null>(null);
  const switchBoard = useSwitchBoard({
    source: 'home_switcher',
    isLocalOnly: own.isLocalOnly,
    inSession: sessionId !== null,
    hasBleLink: bluetooth?.isConnected ?? false,
    onFailed: useCallback(
      (board: UserBoard) => {
        if (getHomeBoardSwitcher().phase === 'open') {
          setFailedBoardName(board.name);
        } else {
          showToast(t('mobile.boardPresence.gymWalls.switchFailed', { board: board.name }), 'error');
        }
      },
      [showToast, t],
    ),
  });

  // A screen that opens over a closing sheet can hang iOS, so it waits until the sheet is gone.
  const afterClose = useRef<(() => void) | null>(null);
  const closeThen = useCallback((go: () => void) => {
    afterClose.current = go;
    closeHomeBoardSwitcher();
  }, []);
  const closeAfterPick = useCallback(
    (board: UserBoard) => {
      if (found === null) {
        closeHomeBoardSwitcher();
        return;
      }
      if (found.boards.some(({ uuid }) => uuid === board.uuid)) {
        const event = gymArrivalSwitched({ evidence: found.evidence, surface: 'sheet' });
        track(event.name, event.properties);
      }
      // Where they were going, unless they closed it or a link took them elsewhere meanwhile. From the sheet on
      // Climbs itself this changes nothing.
      if (getHomeBoardSwitcher().phase === 'open') {
        closeThen(() => router.navigate('/(tabs)/climbs'));
      }
    },
    [found, closeThen, router],
  );

  const isSwitching = useRef(false);
  const selectBoard = useCallback(
    async (board: UserBoard) => {
      if (isSwitching.current) {
        return;
      }
      if (pickedBoard?.uuid === board.uuid) {
        hapticSelection();
        // Staying on it is a pick too: no more card and no switch at this gym.
        noteExplicitBoardPick(board);
        closeAfterPick(board);
        return;
      }
      isSwitching.current = true;
      setFailedBoardName(null);
      try {
        if ((await switchBoard(board, pickedBoard)) === 'switched') {
          closeAfterPick(board);
        }
      } finally {
        isSwitching.current = false;
      }
    },
    [pickedBoard, switchBoard, closeAfterPick],
  );

  const onClose = useCallback(() => {
    // The sheet also says so as a pick or the way to all boards closes it.
    if (found !== null && getHomeBoardSwitcher().phase === 'open') {
      dismissArrival();
      const event = gymArrivalDismissed({ evidence: found.evidence, surface: 'sheet' });
      track(event.name, event.properties);
    }
    closeHomeBoardSwitcher();
  }, [found]);
  const onFullyDismissed = useCallback(() => {
    const go = afterClose.current;
    afterClose.current = null;
    if (settleHomeBoardSwitcher()) {
      go?.();
    }
  }, []);

  const { refetch } = own;
  return {
    boards,
    isLoadingOwn: own.isLoading,
    note: resolveNote(),
    error: failedBoardName && t('mobile.boardPresence.gymWalls.switchFailed', { board: failedBoardName }),
    onSelect: useCallback((board: UserBoard) => void selectBoard(board), [selectBoard]),
    isAsking: found !== null,
    onClose,
    onOpenPicker: useCallback(() => closeThen(openPicker), [closeThen, openPicker]),
    onSignIn: useCallback(() => closeThen(() => openSignIn(router, 'root')), [closeThen, router]),
    onRetry: useCallback(() => void refetch(), [refetch]),
    onFullyDismissed,
  };
}
