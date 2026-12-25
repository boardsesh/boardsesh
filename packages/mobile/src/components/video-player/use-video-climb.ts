import { useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useLocalClimbArt } from '../../hooks/use-local-climb-art';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useClimb } from '../../lib/graphql/hooks';
import { getBoardConfigForClimb } from '../../lib/playlists/board-details-for-playlist';
import { getSprayWall, SPRAY_BOARD_NAME } from '../../lib/spray/spray-wall-registry';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import type { VideoToWatch } from './open-video';

/** The whole climb the way they climbed it, mirrored or not, and a board to draw it on. */
export type VideoClimb = { climb: Climb; board: BoardConfig };

const NOTHING: readonly { boardType: string; climbUuid: string }[] = [];

/**
 * A climb that doesn't say what board it is for is for the one it was found on. `mirrored` is what the picture,
 * the queue and the wall all read, and it is the video's, never what the climb came with.
 */
const complete = (climb: Climb, board: BoardConfig, mirrored: boolean): VideoClimb => ({
  climb: {
    ...climb,
    mirrored,
    boardType: climb.boardType ?? board.boardName,
    layoutId: climb.layoutId ?? board.layoutId,
  },
  board,
});

/** Which board to draw a climb on. The sizes are only known for a climb on a board this phone has. */
function boardFor(boardType: string, layoutId: number | null, sizes: readonly number[] | null, angle: number) {
  const config = getBoardConfigForClimb(boardType, layoutId, sizes);
  return config ? { ...config, setIds: config.setIds.join(','), angle } : null;
}

/**
 * The climb a video is of. A climb's own page hands it over. A profile and a notice only have its name, its id
 * and its layout. The boards on this phone come first, because they also know which sizes the climb is for. For
 * a board that is not on it the layout gives the largest size. Where that could draw another climb (Woods) this
 * is null, and the page offers nothing it can't do. So it is on a spray wall this phone has not opened.
 */
export function useVideoClimb(
  { boardName, uuid, layoutId, angle, isMirror }: ShownVideo['climb'],
  { climb: given, board: givenBoard }: Pick<VideoToWatch, 'climb' | 'board'>,
  /** False where nothing is done with the climb. */
  isWanted: boolean,
): VideoClimb | null {
  const isGiven = given !== undefined && givenBoard !== undefined;
  const isMissing = isWanted && !isGiven && uuid !== '';
  const refs = useMemo(
    () => (isMissing ? [{ boardType: boardName, climbUuid: uuid }] : NOTHING),
    [isMissing, boardName, uuid],
  );
  const { userId, isLoading: isAskingWho } = useStoredUserId(isMissing);
  const { data: art, isLoading: isReading } = useLocalClimbArt(refs, userId);
  // Not before this phone has looked, or the climb would be fetched for one board and then for another.
  const hasLooked = isMissing && !isAskingWho && !isReading;
  const found = isMissing ? art?.[0] : undefined;
  const board = useMemo<BoardConfig | null>(() => {
    if (found) {
      return boardFor(found.boardType, found.layoutId, found.compatibleSizeIds, angle);
    }
    // A spray wall can only be asked about by its own id.
    const canAsk = layoutId !== null && (boardName !== SPRAY_BOARD_NAME || getSprayWall(layoutId) !== null);
    return hasLooked && canAsk ? boardFor(boardName, layoutId, null, angle) : null;
  }, [found, hasLooked, boardName, layoutId, angle]);
  const { data: fetched } = useClimb(board && { ...board, climbUuid: uuid });
  return useMemo(() => {
    if (!isWanted) {
      return null;
    }
    if (isGiven) {
      return complete(given, givenBoard, isMirror);
    }
    return fetched && board ? complete(fetched, board, isMirror) : null;
  }, [isWanted, isGiven, given, givenBoard, fetched, board, isMirror]);
}
