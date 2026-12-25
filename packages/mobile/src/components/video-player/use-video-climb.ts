import { useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useLocalClimbArt } from '../../hooks/use-local-climb-art';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { useClimb } from '../../lib/graphql/hooks';
import { getBoardConfigForClimb } from '../../lib/playlists/board-details-for-playlist';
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

/**
 * The climb a video is of. A climb's own page hands it over. A profile and a notice only have its name and
 * id, and a video does not say which layout its climb is on. The boards on this phone know that, so a climb
 * on one of them is read from there. For any other this is null, and the page offers nothing it can't do.
 */
export function useVideoClimb(
  { boardName, uuid, angle, isMirror }: ShownVideo['climb'],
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
  const { userId } = useStoredUserId(isMissing);
  const { data: art } = useLocalClimbArt(refs, userId);
  const found = isMissing ? art?.[0] : undefined;
  const board = useMemo<BoardConfig | null>(() => {
    const config = found && getBoardConfigForClimb(found.boardType, found.layoutId, found.compatibleSizeIds);
    return config ? { ...config, setIds: config.setIds.join(','), angle } : null;
  }, [found, angle]);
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
