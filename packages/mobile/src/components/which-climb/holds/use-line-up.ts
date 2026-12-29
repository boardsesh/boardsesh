import { useCallback, useMemo, useState } from 'react';
import type { CreateBoardHolds } from '../../../lib/create-board-holds';
import { hapticSelection } from '../../../lib/haptics';
import { isLinedUp, isSoundLineUp, NOT_LINED_UP, type LineUp } from '../../../lib/which-climb/board-line-up';
import { cornerHolds, cornerToTap } from '../../../lib/which-climb/corner-holds';
import { forgetLineUp, lineUpKey, rememberedLineUp, rememberLineUp } from '../../../lib/which-climb/line-up-memory';
import type { SearchedBoard } from '../../../lib/which-climb/searched-boards';

type Taps = {
  key: string;
  lineUp: LineUp;
  /** How many holds they couldn't see for this corner. */
  passed: number;
  /** The last tap can't be right with the corners before it. */
  isOff: boolean;
};

/**
 * Where a board is in the video: the app names a hold, they tap it in the picture, and after four of those it is known
 * where all the others are. The next video of the same shape starts with what came out of the last one.
 */
export function useLineUp(
  { config }: SearchedBoard,
  drawn: CreateBoardHolds | null,
  frameHeight: number,
  alignment = '',
  suggestion?: LineUp,
  onEdit?: (next: LineUp) => void,
) {
  const { boardName, layoutId } = config;
  const key = lineUpKey(config, frameHeight, alignment);
  const [taps, setTaps] = useState<Taps | null>(null);
  const isOwn = taps?.key === key;
  // Never put an unconfirmed guess into the tripod memory for the next recording.
  const lineUp = isOwn ? taps.lineUp : (suggestion ?? rememberedLineUp(config, frameHeight, alignment) ?? NOT_LINED_UP);
  const passed = isOwn ? taps.passed : 0;
  const corners = useMemo(() => drawn && cornerHolds(drawn, boardName, layoutId), [drawn, boardName, layoutId]);
  const target = useMemo(() => corners && cornerToTap(corners, lineUp, passed), [corners, lineUp, passed]);

  const onLineUp = useCallback(
    (next: LineUp) => {
      onEdit?.(next);
      // Moving a corner that is there already doesn't change which one is asked for.
      const isNew = next.board.length !== lineUp.board.length;
      setTaps({ key, lineUp: next, passed: isNew ? 0 : passed, isOff: false });
      if (isLinedUp(next)) {
        rememberLineUp(config, frameHeight, next, alignment);
      }
    },
    [key, config, frameHeight, alignment, lineUp, passed, onEdit],
  );
  const onSpot = useCallback(
    (x: number, y: number) => {
      if (!target) {
        return;
      }
      hapticSelection();
      const next: LineUp = { board: [...lineUp.board, target.hold], frame: [...lineUp.frame, [x, y]] };
      if (isSoundLineUp(next)) {
        onLineUp(next);
      } else {
        onEdit?.(lineUp);
        setTaps({ key, lineUp, passed, isOff: true });
      }
    },
    [target, lineUp, passed, key, onLineUp, onEdit],
  );
  const onPass = useCallback(() => {
    onEdit?.(lineUp);
    setTaps({ key, lineUp, passed: passed + 1, isOff: false });
  }, [key, lineUp, passed, onEdit]);
  const onStartOver = useCallback(() => {
    forgetLineUp(config, frameHeight, alignment);
    onLineUp(NOT_LINED_UP);
  }, [config, frameHeight, alignment, onLineUp]);
  return {
    lineUp,
    target,
    isRemembered: !isOwn && !suggestion && isLinedUp(lineUp),
    hasKickboard: corners?.hasKickboard ?? false,
    isOff: isOwn && taps.isOff,
    onSpot,
    onLineUp,
    onPass,
    onStartOver,
  };
}

export type LiningUp = ReturnType<typeof useLineUp>;
