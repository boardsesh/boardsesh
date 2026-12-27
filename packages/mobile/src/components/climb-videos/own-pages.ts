import { postOf, type LogVideos } from '../../lib/climb-videos/log-videos';
import { postFates } from '../../lib/climb-videos/post-fates';
import { attemptPages, onceEach, type OwnPage } from '../video-player/own-videos';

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

/**
 * What of these is new after the pages there are. An attempt can be on a page already when its own post turns up, and
 * that is the same video.
 */
export function pagesAfter(known: readonly OwnPage[], found: readonly OwnPage[]): readonly OwnPage[] {
  const names = postFates.names();
  const seen = new Set(known.flatMap((page) => (page.kind === 'attempt' ? (postOf(page.attempt, names) ?? []) : [])));
  return onceEach(found, known).filter((page) => page.kind === 'attempt' || !seen.has(page.video.id));
}
