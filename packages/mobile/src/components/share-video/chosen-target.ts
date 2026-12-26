import { getBoardCapabilities } from '@boardsesh/board-config';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import type { WhichClimbItem } from '../../lib/share-video/which-climb-list';
import { tickToClimb } from '../../lib/tick-to-climb';
import { targetWithoutClimb, videoPostTarget, type VideoPostTarget } from '../video-post/video-post-target';

/** A row that is a climb. */
export type ClimbItem = Extract<WhichClimbItem, { kind: 'log' | 'climb' }>;

/** The climb of a row, at the angle and the way round that it was climbed. */
export function targetOf(item: ClimbItem): VideoPostTarget {
  if (item.kind === 'climb') {
    const { climb, board } = item;
    const { config } = board;
    // On such a board every climb has one angle, and a search for a name finds them all.
    const angle = getBoardCapabilities(config.boardName).angleBoundClimbs
      ? (climb.statsAngle ?? config.angle)
      : config.angle;
    return videoPostTarget(climb, { ...config, angle }, false);
  }
  const { boardType, climbUuid, climbName, angle, isMirror, layoutId, renderBoard } = item.log;
  // A log may have no grade of its own. The row has the crowd's then, and so does the Post screen.
  const difficultyName = item.log.difficultyName ?? item.log.consensusDifficultyName;
  const climb = tickToClimb({ ...item.log, difficultyName });
  const config = renderBoardToPlaylistConfig(boardType, layoutId, renderBoard);
  const target =
    climb && config
      ? videoPostTarget(climb, { ...config, setIds: config.setIds.join(','), angle }, isMirror)
      : targetWithoutClimb({ boardName: boardType, uuid: climbUuid, name: climbName, angle, isMirror }, difficultyName);
  // Then the video names the board of that log or none, and not the one they are at now.
  return { ...target, isFromLog: true, logUuids: [item.log.uuid] };
}
