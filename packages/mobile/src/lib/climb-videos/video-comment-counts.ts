// How many comments a video has, for as long as this phone knows better than a list does. A video is on several
// screens at once, each with its own copy of it, so they all look here first. Works like `video-likes.ts`, also in
// that a log and its videos are one entry.

import { videoLogs } from './video-logs';

type Known = {
  /** What the server has, as far as this phone can tell. */
  settled: number;
  /** What was written or taken away here and has no answer yet, one number each. */
  underway: Map<symbol, number>;
  /** What the screens show. */
  shown: number;
  /** When it last heard about it, by the clock below. */
  heardAt: number;
};

export function createVideoCommentCounts(keyOf: (id: string) => string = (id) => id) {
  const known = new Map<string, Known>();
  const listeners = new Set<() => void>();
  /** Goes up with every question and every answer here, to tell which of two is the newer one. */
  let clock = 0;
  const tell = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const update = (video: Known) => {
    video.shown = Math.max(
      0,
      [...video.underway.values()].reduce((sum, by) => sum + by, video.settled),
    );
    tell();
  };

  return {
    /** Nothing for a video that was in no list yet: then its own count is right. */
    get: (id: string): number | undefined => known.get(keyOf(id))?.shown,
    /** The log that a video is on came in. */
    join(videoId: string, logUuid: string) {
      const own = known.get(videoId);
      known.delete(videoId);
      if (own && !known.has(logUuid)) {
        known.set(logUuid, own);
      }
      if (own || known.has(logUuid)) {
        tell();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Shows it at once. Call what it returns with how it ended: false takes it back. */
    change(id: string, by: number, listed: number): (isDone: boolean) => void {
      const video = known.get(keyOf(id)) ?? { settled: listed, underway: new Map(), shown: listed, heardAt: clock };
      const mine = Symbol('change');
      known.set(keyOf(id), video);
      video.underway.set(mine, by);
      update(video);
      return (isDone) => {
        // Not by its id: the log it is on can come or go while a comment is on its way.
        if (![...known.values()].includes(video) || !video.underway.delete(mine)) {
          return;
        }
        if (isDone) {
          clock += 1;
          video.heardAt = clock;
          video.settled = Math.max(0, video.settled + by);
        }
        update(video);
      };
    },
    /** The moment to give to `hear`, taken when a list is asked for. */
    now: () => {
      clock += 1;
      return clock;
    },
    /**
     * What a list says, also about a video nobody touched here: the player keeps the one it was opened with. A list
     * that was asked for before the last answer is older news. While something is on its way nobody knows whether
     * the list has it already, so that one waits for the next list.
     */
    hear(rows: readonly { id: string; commentCount?: number | null }[], askedAt: number) {
      let isNews = false;
      for (const { id, commentCount } of rows) {
        const count = commentCount ?? 0;
        const video = known.get(keyOf(id));
        if (!video || (video.underway.size === 0 && video.heardAt <= askedAt)) {
          isNews ||= video?.shown !== count;
          known.set(keyOf(id), { settled: count, underway: new Map(), shown: count, heardAt: askedAt });
        }
      }
      if (isNews) {
        tell();
      }
    },
    /** For the next account. */
    clear() {
      if (known.size > 0) {
        known.clear();
        tell();
      }
    },
  };
}

export const videoCommentCounts = createVideoCommentCounts(videoLogs.keyOf);
