import type { AttemptProject } from '../../lib/attempts/types';
import { currentArchive } from '../../lib/attempts/use-archive';
import { whatOpens, type LogVideos } from '../../lib/climb-videos/log-videos';
import { hapticSelection } from '../../lib/haptics';
import { openAttempts } from '../attempts/open-attempts';
import { openVideo } from '../video-player/open-video';

type Opening = {
  /** Whose log it is. The player goes on with their other videos. */
  climberId: string | undefined;
  /** For their own logs, which can have saved attempts. */
  project?: AttemptProject;
  leaveClimb?: (push: () => void) => void;
};

/**
 * What a tap on the picture of a log does. Posted videos open in the player, this log's first. As soon as there
 * is a private attempt it is My attempts, so nobody has to wonder whether that one is posted.
 */
export function openLogVideos(videos: LogVideos, { climberId, project, leaveClimb }: Opening): void {
  const { front, posted, saved } = videos;
  hapticSelection();
  const opens = whatOpens(videos);
  if (opens === 'player') {
    const video = front.kind === 'posted' ? front.video : posted[0];
    const userId = climberId ?? video.climber?.id;
    openVideo({
      video,
      list: userId ? { videos: posted, from: { kind: 'climber', userId } } : undefined,
      leaveClimb,
    });
    return;
  }
  const archive = currentArchive();
  if (project && archive) {
    openAttempts(project, archive.owner, opens === 'attempt' ? saved[0] : undefined);
  }
}
