// How many comments a video has, for as long as this phone knows better than a list does. A video is on several
// screens at once, each with its own copy of it, so they all look here first. Works like `video-likes.ts`.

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

export function createVideoCommentCounts() {
  const known = new Map<string, Known>();
  const listeners = new Set<() => void>();
  /** Counts answers, to tell which of two is the newer one. */
  let clock = 0;
  const update = (video: Known) => {
    video.shown = Math.max(
      0,
      [...video.underway.values()].reduce((sum, by) => sum + by, video.settled),
    );
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    /** Nothing for a video whose comments nobody touched here: then its own count is right. */
    get: (id: string): number | undefined => known.get(id)?.shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Shows it at once. Call what it returns with how it ended: false takes it back. */
    change(id: string, by: number, listed: number): (isDone: boolean) => void {
      const video = known.get(id) ?? { settled: listed, underway: new Map(), shown: listed, heardAt: clock };
      const mine = Symbol('change');
      known.set(id, video);
      video.underway.set(mine, by);
      update(video);
      return (isDone) => {
        if (known.get(id) !== video || !video.underway.delete(mine)) {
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
    now: () => clock,
    /**
     * What a list says. One that was asked for before the last answer here is older news. While something is on
     * its way nobody knows whether the list has it already, so that one waits for the next list.
     */
    hear(rows: readonly { id: string; commentCount?: number | null }[], askedAt: number) {
      for (const { id, commentCount } of rows) {
        const video = known.get(id);
        const count = commentCount ?? 0;
        if (video && video.underway.size === 0 && video.heardAt <= askedAt && video.settled !== count) {
          clock += 1;
          video.heardAt = clock;
          video.settled = count;
          update(video);
        }
      }
    },
    /** For the next account. */
    clear() {
      if (known.size > 0) {
        known.clear();
        for (const listener of listeners) {
          listener();
        }
      }
    },
  };
}

export const videoCommentCounts = createVideoCommentCounts();
