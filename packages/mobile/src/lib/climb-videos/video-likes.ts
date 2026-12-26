// The likes this phone gave or took back, for as long as it knows more about them than a list does. A video is on
// several screens at once, each with its own copy of it: the climb's list, the climber's, a page of the player.
// They all look here first, so they agree. A log and its videos are one entry (`video-logs.ts`).

import { videoLogs } from './video-logs';

export type VideoLike = { liked: boolean; count: number };

type Known = {
  /** What the screens show: the server's word, with a tap on top that it has not heard of yet. */
  shown: VideoLike;
  /** The last the server said. */
  answered: VideoLike;
  isSending: boolean;
  /** From the last tap. It can have been on another end than the one before. */
  cast: Cast;
  /** When it last heard from the server about it, by the clock below. */
  heardAt: number;
};

type Cast = (wish: boolean) => Promise<VideoLike>;

export type WishResult = {
  /** A request failed on the way, so nobody knows for sure what the server has. */
  hasFailed: boolean;
  /** What they wished last is not what shows now. */
  isLost: boolean;
};

const withWish = ({ liked, count }: VideoLike, wish: boolean): VideoLike => ({
  liked: wish,
  count: Math.max(0, count + Number(wish) - Number(liked)),
});

export function createVideoLikes(keyOf: (id: string) => string = (id) => id) {
  const known = new Map<string, Known>();
  const listeners = new Set<() => void>();
  /** Counts answers, to tell which of two is the newer one. */
  let clock = 0;
  const tell = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  /** Under any id: the log it is on can come or go while a like is on its way. */
  const isKept = (video: Known) => [...known.values()].includes(video);
  const answer = (video: Known, answered: VideoLike, shown: VideoLike) => {
    clock += 1;
    Object.assign(video, { answered, shown, heardAt: clock });
    tell();
  };

  return {
    /** The same object until it changes. Nothing for a video that was never tapped: then its own like is right. */
    get: (id: string): VideoLike | undefined => known.get(keyOf(id))?.shown,
    /** The log that a video is on came in. What was tapped on the video goes on there, unless the log has its own. */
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

    /** What a log's own row says about it, which is newer than what this phone remembers from an earlier tap. */
    correct(id: string, like: VideoLike) {
      const video = known.get(keyOf(id));
      if (video && !video.isSending && (video.shown.liked !== like.liked || video.shown.count !== like.count)) {
        answer(video, like, like);
      }
    },

    /**
     * Shows the wish at once and tells the server with `cast`, which answers how it stands and rejects when that is
     * not known. One request at a time: what they wish meanwhile waits, and only the last of it is sent. Never
     * rejects itself. When the wish is lost it shows what the server said last.
     */
    async wish(id: string, wish: boolean, from: VideoLike, cast: Cast): Promise<WishResult> {
      const result = { hasFailed: false, isLost: false };
      const video = known.get(keyOf(id)) ?? { shown: from, answered: from, isSending: false, cast, heardAt: clock };
      if (video.shown.liked === wish) {
        return result;
      }
      known.set(keyOf(id), video);
      video.shown = withWish(video.answered, wish);
      video.cast = cast;
      tell();
      if (video.isSending) {
        return result;
      }
      video.isSending = true;
      let isUnsure = false;
      while (isUnsure || video.shown.liked !== video.answered.liked) {
        const sent = video.shown.liked;
        const answered = await cast(sent).catch(() => null);
        if (known.get(keyOf(id)) !== video) {
          if (isKept(video)) {
            // The video went to another log or to none. The answer is about where it is now, so for the log it left
            // what showed before the tap comes back. A change of mind still goes to where they tapped last.
            const { liked } = video.shown;
            const stands = (answered ?? video.answered).liked;
            video.isSending = false;
            answer(video, video.answered, video.answered);
            const last = liked === sent ? answered : await video.cast(liked).catch(() => null);
            result.hasFailed = last === null;
            result.isLost = result.hasFailed && liked !== stands;
          }
          return result;
        }
        const { liked } = video.shown;
        // A request that failed can have arrived all the same, with only its answer lost. So a change of mind is
        // sent also when it is what the server said last.
        isUnsure = answered === null && liked !== sent;
        if (answered) {
          // Without a newer wish the server has the last word, also when that is not what they asked for.
          answer(video, answered, liked === sent ? answered : withWish(answered, liked));
        } else {
          result.hasFailed = true;
          if (!isUnsure) {
            result.isLost = liked !== video.answered.liked;
            answer(video, video.answered, video.answered);
          }
        }
      }
      video.isSending = false;
      return result;
    },

    /** The moment to give to `hear`, taken when a list is asked for. */
    now: () => clock,
    /** What a list says. One that was asked for before the last answer here is older news, and changes nothing. */
    hear(rows: readonly { id: string; likeCount: number; viewerLiked: boolean }[], askedAt: number) {
      for (const { id, likeCount: count, viewerLiked: liked } of rows) {
        const video = known.get(keyOf(id));
        const isNews = video && (video.shown.count !== count || video.shown.liked !== liked);
        if (isNews && !video.isSending && video.heardAt <= askedAt) {
          answer(video, { liked, count }, { liked, count });
        }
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

export const videoLikes = createVideoLikes(videoLogs.keyOf);
