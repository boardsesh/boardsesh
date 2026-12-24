import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { resolveTickMirror } from '../../lib/queue-mirror-orientation';
import type { BoardConfig } from './play-drawer-types';

type TickTarget = { climb: Climb; boardConfig: BoardConfig; isMirror: boolean };

/** `boardType` rather than `boardName`: the active board as the board list stores it. */
type ActiveBoard = Omit<BoardConfig, 'boardName'> & { boardType: string };

type PlayTickOpenerInput = {
  displayedClimb: Climb | null | undefined;
  displayedQueueItemUuid: string | null | undefined;
  /** The board the displayed climb is drawn on. */
  boardConfig: BoardConfig;
  activeBoard: ActiveBoard | null | undefined;
  isPreview: boolean;
  isMirrored: boolean;
  getQueueSnapshot: () => Parameters<typeof resolveTickMirror>[0];
  /** Sent with `Quick Tick Opened` beside where the tap was. */
  analytics: Record<string, unknown>;
  resetZoomRef: RefObject<(() => void) | null>;
  setTickTarget: Dispatch<SetStateAction<TickTarget | null>>;
  setIsTickBarActive: (active: boolean) => void;
};

/**
 * Every way into the player's own tick sheet: the ⋯ menu's climb, the tick
 * button, and the Logbook card's "Log a try". They share one sheet and one
 * pinned target, so no entry point can log a climb the others would not.
 */
export function usePlayTickOpener(input: PlayTickOpenerInput) {
  // The callbacks read the player as it is at the tap, so their identity never
  // changes and the memoised sections below the fold keep their props.
  const latest = useRef(input);
  latest.current = input;

  // ⋯ tick: open the drawer's OWN in-tree tick sheet (it stacks above the `/play`
  // modal) instead of the root LogAscent sheet, which mounts behind `/play` —
  // presenting it dismisses `/play` and the tick sheet closes on its own. Pin the
  // climb/board the menu was opened for so a mid-menu queue change can't retarget
  // it. ⋯ offers no tick row today (the hero button is always there), but the menu
  // still takes the opener so a row added later can't fall back to the root sheet.
  const openForClimb = useCallback(
    (targetClimb: Climb, targetBoardConfig: BoardConfig, source?: { queueItemUuid?: string }) => {
      const {
        activeBoard,
        displayedClimb,
        displayedQueueItemUuid,
        getQueueSnapshot,
        isMirrored,
        isPreview,
        resetZoomRef,
        setIsTickBarActive,
        setTickTarget,
      } = latest.current;
      resetZoomRef.current?.();
      const matchesActiveBoard =
        activeBoard?.boardType === targetBoardConfig.boardName &&
        activeBoard.layoutId === targetBoardConfig.layoutId &&
        activeBoard.sizeId === targetBoardConfig.sizeId &&
        activeBoard.setIds === targetBoardConfig.setIds &&
        activeBoard.angle === targetBoardConfig.angle;
      const showsTarget = targetClimb.uuid === displayedClimb?.uuid;
      const resolveQueueItemUuid = () => {
        if (source) {
          return source.queueItemUuid;
        }
        return showsTarget ? (displayedQueueItemUuid ?? undefined) : undefined;
      };
      setTickTarget({
        climb: targetClimb,
        boardConfig: targetBoardConfig,
        isMirror:
          !source && isPreview && showsTarget
            ? isMirrored
            : resolveTickMirror(getQueueSnapshot(), targetClimb, resolveQueueItemUuid(), matchesActiveBoard),
      });
      setIsTickBarActive(true);
    },
    [],
  );

  const openForDisplayed = useCallback((source: 'play_fab' | 'logbook_card') => {
    const {
      analytics,
      boardConfig,
      displayedClimb,
      displayedQueueItemUuid,
      getQueueSnapshot,
      isMirrored,
      isPreview,
      resetZoomRef,
      setIsTickBarActive,
      setTickTarget,
    } = latest.current;
    resetZoomRef.current?.();
    // Track only when a climb is displayed: the sheet itself is gated on
    // `displayedClimb`, and a null climbUuid would pollute the
    // Dismissed + Saved <= Opened watchdog this event exists to power.
    if (!displayedClimb) {
      return;
    }
    track(SHARED_EVENTS.QuickTickOpened, {
      ...analytics,
      climbUuid: displayedClimb.uuid,
      layoutId: boardConfig.layoutId ?? null,
      source,
    });
    // Keep the draft tied to its target even if the live queue or privacy changes.
    setTickTarget({
      climb: displayedClimb,
      boardConfig,
      isMirror: isPreview
        ? isMirrored
        : resolveTickMirror(getQueueSnapshot(), displayedClimb, displayedQueueItemUuid ?? undefined),
    });
    setIsTickBarActive(true);
  }, []);

  const openFromFab = useCallback(() => openForDisplayed('play_fab'), [openForDisplayed]);
  const openFromLogbookCard = useCallback(() => openForDisplayed('logbook_card'), [openForDisplayed]);

  return { openForClimb, openFromFab, openFromLogbookCard };
}
