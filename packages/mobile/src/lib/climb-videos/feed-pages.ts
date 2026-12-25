import type { ClimbVideoFeed, VideoFeedBoard } from '../video-post/climb-video-requests';
import { isHidden } from './gone-videos';
import { shownRow, type ShownVideo } from './shown-video';

/** As much of a feed as this phone has. */
export type FeedPages = {
  videos: readonly ShownVideo[];
  /** By the id of a video. As the server says it: this app may not know every one. */
  reasons: ReadonlyMap<string, string>;
  /** The server's place in its order. Null before the first page. */
  after: string | null;
  hasMore: boolean;
};

/** What Home hands to the player: the feed it is from, and where that goes on. */
export type StartedFeed = Omit<FeedPages, 'videos'> & { board: VideoFeedBoard };

export const NO_PAGES: FeedPages = { videos: [], reasons: new Map(), after: null, hasMore: true };

/**
 * The feed with one more page at its end. A video they already have keeps its place and its reason, whichever
 * page brings it again, and one that is off this phone's screens doesn't come in.
 */
export function withFeedPage(
  known: FeedPages,
  { items, endCursor, hasMore }: ClimbVideoFeed,
  gone: ReadonlySet<string>,
): FeedPages {
  const reasons = new Map(known.reasons);
  const have = new Set(known.videos.map(({ id }) => id));
  const added = items.flatMap(({ video: row, reason }) => {
    const video = shownRow(row);
    if (have.has(row.id) || isHidden(gone, video)) {
      return [];
    }
    have.add(row.id);
    reasons.set(row.id, reason);
    return video;
  });
  return {
    videos: added.length > 0 ? [...known.videos, ...added] : known.videos,
    reasons,
    after: endCursor ?? null,
    // Without a place to go on from, asking again would start over.
    hasMore: hasMore && Boolean(endCursor),
  };
}
