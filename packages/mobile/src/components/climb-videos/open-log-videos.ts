import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { hapticSelection } from '../../lib/haptics';
import { openVideo } from '../video-player/open-video';

/** Plays the videos of a log of their own. Whoever shows the log knows what comes after it. */
export type PlayOwnLog = (logUuid: string, videos: LogVideos) => void;

/** What a tap on the picture of another climber's log does: it plays, and then their other videos do. */
export function openLogVideos(
  { posted }: LogVideos,
  { climberId, leaveClimb }: { climberId: string | undefined; leaveClimb?: (push: () => void) => void },
): void {
  hapticSelection();
  const [video] = posted;
  if (!video) {
    return;
  }
  const userId = climberId ?? video.climber?.id;
  openVideo({
    video,
    list: userId ? { videos: posted, from: { kind: 'climber', userId } } : undefined,
    leaveClimb,
    source: 'logbook',
  });
}
