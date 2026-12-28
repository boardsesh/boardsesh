import { useCallback, useMemo, useState } from 'react';
import type { CreateBoardHolds } from '../../../lib/create-board-holds';
import { hapticSelection } from '../../../lib/haptics';
import { isLinedUp, isSound, NOT_LINED_UP, type LineUp } from '../../../lib/which-climb/board-line-up';
import { cornerHolds, cornerToTap } from '../../../lib/which-climb/corner-holds';
import { lineUpKey, rememberedLineUp, rememberLineUp } from '../../../lib/which-climb/line-up-memory';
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
export function useLineUp({ config }: SearchedBoard, drawn: CreateBoardHolds | null, frameHeight: number) {
  const { boardName, layoutId } = config;
  const key = lineUpKey(config, frameHeight);
  const [taps, setTaps] = useState<Taps | null>(null);
  const isOwn = taps?.key === key;
  const lineUp = isOwn ? taps.lineUp : (rememberedLineUp(config, frameHeight) ?? NOT_LINED_UP);
  const passed = isOwn ? taps.passed : 0;
  const corners = useMemo(() => drawn && cornerHolds(drawn, boardName, layoutId), [drawn, boardName, layoutId]);
  const target = useMemo(() => corners && cornerToTap(corners, lineUp, passed), [corners, lineUp, passed]);

  const onLineUp = useCallback(
    (next: LineUp) => {
      setTaps({ key, lineUp: next, passed: 0, isOff: false });
      if (isLinedUp(next)) {
        rememberLineUp(config, frameHeight, next);
      }
    },
    [key, config, frameHeight],
  );
  const onSpot = useCallback(
    (x: number, y: number) => {
      if (!target) {
        return;
      }
      hapticSelection();
      const next: LineUp = { board: [...lineUp.board, target.hold], frame: [...lineUp.frame, [x, y]] };
      if (isSound(next.frame, 1)) {
        onLineUp(next);
      } else {
        setTaps({ key, lineUp, passed, isOff: true });
      }
    },
    [target, lineUp, passed, key, onLineUp],
  );
  const onPass = useCallback(() => setTaps({ key, lineUp, passed: passed + 1, isOff: false }), [key, lineUp, passed]);
  const onStartOver = useCallback(() => onLineUp(NOT_LINED_UP), [onLineUp]);
  return {
    lineUp,
    target,
    hasKickboard: corners?.hasKickboard ?? false,
    isOff: isOwn && taps.isOff,
    onSpot,
    onLineUp,
    onPass,
    onStartOver,
  };
}

export type LiningUp = ReturnType<typeof useLineUp>;
