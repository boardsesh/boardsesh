import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../lib/tick-to-climb';
import { targetAt, targetWithoutClimb, videoPostTarget, type VideoPostTarget } from '../video-post/video-post-target';
import type { ClimbPick } from '../which-climb/climb-pick';

function targetOfLog({ project, log }: Required<Pick<ClimbPick, 'project' | 'log'>>): VideoPostTarget {
  const { boardName, climbUuid: uuid, climbName: name, angle, isMirror } = project;
  // A log may have no grade of its own. The row has the crowd's then, and so does the Post screen.
  const difficultyName = log.difficultyName ?? log.consensusDifficultyName;
  const climb = tickToClimb({ ...log, difficultyName });
  const config = renderBoardToPlaylistConfig(boardName, log.layoutId, log.renderBoard);
  return climb && config
    ? videoPostTarget(climb, { ...config, setIds: config.setIds.join(','), angle }, isMirror)
    : targetWithoutClimb({ boardName, uuid, name, angle, isMirror }, difficultyName);
}

/** The climb they chose, at the angle and the way round that it was climbed. */
export function targetOf({ project, log, found }: ClimbPick): VideoPostTarget {
  const { boardName, climbUuid: uuid, climbName: name, angle, isMirror, tickUuid } = project;
  const resolve = () => {
    if (log) {
      return targetOfLog({ project, log });
    }
    return found
      ? targetAt(videoPostTarget(found.climb, found.board, false), project)
      : targetWithoutClimb({ boardName, uuid, name, angle, isMirror }, null);
  };
  // On a log the video names the board of that log or none, and not the one they are at now.
  return tickUuid === null ? resolve() : { ...resolve(), isFromLog: true, logUuids: [tickUuid] };
}
