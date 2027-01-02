import { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import type { BoardName } from '@boardsesh/shared-schema';
import { useBoardRenderData } from '../../../lib/use-board-render-data';
import type { PlaylistCoverRender } from '../../../lib/playlists/playlist-cover-board';
import { textFontScale } from '../../../theme/dynamic-type';
import { coverBoardAspect } from '../../playlist/playlist-cover-layout';

/** One climb on a Home shelf, ready to draw. Keep its identity: every card is memoized on it. */
export type HomeCardClimb = {
  climbUuid: string;
  name: string;
  /** Null or empty while there is nothing to draw: the card shows its plain ground then. */
  frames: string | null;
  board: { boardName: BoardName | null; layoutId: number; sizeId: number; setIds: string } | null;
};

/** A 7x10 Homewall's shape, for a climb whose board is not known. */
const UNKNOWN_ASPECT = 0.7;

/** What of a climb can be drawn: null without holds, or on a board this app does not know. */
export function useCardRender(climb: HomeCardClimb): PlaylistCoverRender | null {
  return useMemo(() => {
    const { climbUuid, frames, board } = climb;
    return frames && board?.boardName
      ? {
          climbUuid,
          frames,
          boardName: board.boardName,
          layoutId: board.layoutId,
          sizeId: board.sizeId,
          setIds: board.setIds,
        }
      : null;
  }, [climb]);
}

/** A board's width over its height. A spray wall has its shape once the phone has read the wall. */
export function useCardAspect(render: PlaylistCoverRender | null): number {
  const wall = useBoardRenderData(render?.boardName === 'spray' ? render : null);
  return useMemo(() => {
    if (wall) {
      return wall.boardWidth / wall.boardHeight;
    }
    return render ? coverBoardAspect(render) : UNKNOWN_ASPECT;
  }, [render, wall]);
}

/** Where a card's text stops growing with the climber's text size. */
export const CARD_TEXT_MAX_SCALE = 1.5;

/** How much a card with its text inside grows with it. Never smaller than drawn. */
export function useCardTextScale(): number {
  const { fontScale } = useWindowDimensions();
  return Math.min(CARD_TEXT_MAX_SCALE, Math.max(1, textFontScale('footnote', fontScale, Platform.OS)));
}
