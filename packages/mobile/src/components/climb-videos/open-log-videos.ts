import type { AttemptProject } from '../../lib/attempts/types';
import { currentArchive } from '../../lib/attempts/use-archive';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { hapticSelection } from '../../lib/haptics';
import { openAttempts } from '../attempts/open-attempts';
import { openAttemptVideos, openVideo } from '../video-player/open-video';

type Opening = {
  /** Whose log it is. The player goes on with their other videos. */
  climberId: string | undefined;
  /** For their own logs, which can have saved attempts. */
  project?: AttemptProject;
  leaveClimb?: (push: () => void) => void;
};

/**
 * What a tap on the picture of a log does: it plays, always. The posted videos of this log come first, and then
 * its private attempts. My attempts is in the ⋯ of the player, also for an attempt that is not counted here.
 */
export function openLogVideos(
  { posted, saved, hasUncounted }: LogVideos,
  { climberId, project, leaveClimb }: Opening,
): void {
  hapticSelection();
  const archive = project ? currentArchive() : null;
  const seeAttempts = project && archive ? () => openAttempts(project, archive.owner) : null;
  const attemptsOfLog =
    hasUncounted && seeAttempts ? { videos: posted.map(({ id }) => id), open: seeAttempts } : undefined;
  if (archive && saved.length > 0) {
    openAttemptVideos({ owner: archive.owner, posted, attempts: saved, seeAttempts, leaveClimb, attemptsOfLog });
    return;
  }
  const [video] = posted;
  if (!video) {
    return;
  }
  const userId = climberId ?? video.climber?.id;
  openVideo({
    video,
    list: userId ? { videos: posted, from: { kind: 'climber', userId } } : undefined,
    leaveClimb,
    attemptsOfLog,
  });
}
