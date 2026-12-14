import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';
import type { Climb } from '@boardsesh/queue';
import { useOptionalBoardActions, useOptionalBoardLogbook } from '@boardsesh/board-react';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { useTheme } from '../../providers/theme-provider';
import { useQueueActions, useQueueSessionId } from '../../providers/queue-provider';
import { useDrawerHost, type BoardConfig } from '../../providers/drawer-host-provider';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { springs } from '../../theme/animations';
import { hapticSelection } from '../../lib/haptics';
import { countSentAscents } from '../../lib/ascent-status-utils';
import type { AccessoryPlacement } from '../../lib/analytics-board-connect';
import { resolveTickMirror } from '../../lib/queue-mirror-orientation';
import { resolveClimbRenderBoard } from '../../lib/boards/climb-render-board';
import { isQuantumClimbTarget, useRunAvailableClimbAction } from '../../hooks/use-climb-target-availability';

/**
 * `placement` is set only by the tab-bar accessory platter's tick, so its Quick
 * Tick Opened can be told apart from the JS bars that share `source: 'queue_bar'`.
 *
 * `isMirrorOverride` is the flip the bar draws when it shows the climber's last
 * pick (owner decision A): a preview's own flip, never its queue slot's
 * committed one, as the player logs a preview's `isMirrored`.
 */
export function useLogAscentAction(
  climb: Climb,
  placement?: AccessoryPlacement,
  queueItemUuid?: string,
  isMirrorOverride?: boolean,
  boardConfigOverride?: BoardConfig,
) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { boardConfig: activeBoard, openLogAscent } = useDrawerHost();
  const targetBoard = boardConfigOverride ?? activeBoard;
  const boardConfig = useMemo(
    () =>
      isQuantumClimbTarget(climb, targetBoard)
        ? (resolveClimbRenderBoard(climb, targetBoard, { loadMissingSpray: false })?.boardConfig ?? null)
        : activeBoard,
    [climb, targetBoard, activeBoard],
  );
  const runClimbAction = useRunAvailableClimbAction(climb, targetBoard);
  const { sessionId } = useQueueSessionId();
  const { getQueueSnapshot } = useQueueActions();
  const boardLogbook = useOptionalBoardLogbook();
  const boardActions = useOptionalBoardActions();
  const reduceMotion = useReduceMotion();

  const angle = climb.angle;

  // Count of send/flash ticks for this climb at this angle — the same logbook
  // selector the climb-row status glyph uses, so the toolbar and the list
  // marker agree.
  const sentCount = useMemo(
    () => (boardLogbook ? countSentAscents(boardLogbook.logbook, climb.uuid, angle) : 0),
    [boardLogbook, climb.uuid, angle],
  );
  const isLogged = sentCount > 0;

  // Make sure the current climb's ticks are loaded, even when it isn't one of
  // the visible list rows the screen already fetched, so the ticked-state is
  // accurate on every tab.
  useEffect(() => {
    if (boardActions && climb.uuid) {
      void boardActions.getLogbook([climb.uuid]);
    }
  }, [boardActions, climb.uuid]);

  // Success burst: pop once when a fresh send/flash lands for the climb the user
  // just ticked. `pendingRef` (armed on press) gates out the false positive of
  // the logbook simply finishing its initial load for an already-logged climb,
  // and the baseline resets per climb so switching to a logged climb never pops.
  const pop = useSharedValue(1);
  const pendingRef = useRef(false);
  const baselineRef = useRef<{ uuid: string; count: number } | null>(null);
  useEffect(() => {
    const baseline = baselineRef.current;
    if (!baseline || baseline.uuid !== climb.uuid) {
      baselineRef.current = { uuid: climb.uuid, count: sentCount };
      pendingRef.current = false;
      return;
    }
    if (sentCount > baseline.count) {
      if (pendingRef.current && !reduceMotion) {
        pop.value = withSequence(withSpring(1.18, springs.bouncy), withSpring(1, springs.snappy));
      }
      pendingRef.current = false;
    }
    baselineRef.current = { uuid: climb.uuid, count: sentCount };
  }, [climb.uuid, sentCount, reduceMotion, pop]);

  const popStyle = useAnimatedStyle(() => ({ transform: [{ scale: pop.value }] }));

  const logAscent = useCallback(() => {
    if (!boardConfig) {
      return;
    }
    pendingRef.current = true;
    hapticSelection();
    track(SHARED_EVENTS.QuickTickOpened, {
      climbUuid: climb.uuid,
      layoutId: boardConfig.layoutId ?? null,
      source: 'queue_bar',
      ...(placement ? { placement } : {}),
    });
    const matchesBoard =
      (climb.boardType == null || climb.boardType === boardConfig.boardName) &&
      (climb.layoutId == null || climb.layoutId === boardConfig.layoutId);
    const isMirror = isMirrorOverride ?? resolveTickMirror(getQueueSnapshot(), climb, queueItemUuid, matchesBoard);
    openLogAscent({
      climb,
      climbUuid: climb.uuid,
      climbName: climb.name,
      boardName: boardConfig.boardName,
      angle,
      isMirror,
      isBenchmark: climb.benchmark_difficulty != null,
      baseAscensionistCount: climb.ascensionist_count ?? 0,
      layoutId: boardConfig.layoutId,
      sizeId: boardConfig.sizeId,
      setIds: boardConfig.setIds,
      sessionId,
      consensusGradeName: climb.difficulty,
    });
  }, [
    openLogAscent,
    boardConfig,
    sessionId,
    climb,
    angle,
    placement,
    queueItemUuid,
    isMirrorOverride,
    getQueueSnapshot,
  ]);

  const handleLogAscentPress = useCallback(() => runClimbAction(logAscent), [runClimbAction, logAscent]);

  // The tick stays an action in the same label colour, even on a logged climb.
  // Its accessibility label still announces that the climb was already logged.
  const iconColor = systemColors.label;

  const baseLabel = t('mobile.queue.logAscent');
  const accessibilityLabel = isLogged ? `${baseLabel}, ${t('mobile.queue.alreadyLogged')}` : baseLabel;

  return {
    accessibilityLabel,
    disabled: !boardConfig,
    fallbackColor: systemColors.fill,
    handleLogAscentPress,
    iconColor,
    popStyle,
  };
}
