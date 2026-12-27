import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { attemptPages, type OwnPage } from '../video-player/own-videos';

/**
 * The videos of one of their own logs as pages of the player: what is posted first, and then its private attempts.
 * My attempts is in the ⋯ of an attempt, and of a posted video whose log has an attempt that is on no page.
 */
export function ownPages(videos: LogVideos | null, seeAttempts: (() => void) | null): readonly OwnPage[] {
  if (!videos) {
    return [];
  }
  const { posted, saved, hasUncounted } = videos;
  return [
    ...posted.map((video) => ({ kind: 'posted', video, seeAttempts: hasUncounted ? seeAttempts : null }) as const),
    ...attemptPages(saved, seeAttempts),
  ];
}
