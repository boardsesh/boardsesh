// The likes this phone gave or took back, for as long as it knows more about them than a list does. A video is on
// several screens at once, each with its own copy of it: the climb's list, the climber's, a page of the player.
// They all look here first, so they agree.

export type VideoLike = { liked: boolean; count: number };

type Known = {
  /** What the screens show: the server's word, with a tap on top that it has not heard of yet. */
  shown: VideoLike;
  /** The last the server said. */
  answered: VideoLike;
  isSending: boolean;
  /** When it last heard from the server about it, by the clock below. */
  heardAt: number;
};

const withWish = ({ liked, count }: VideoLike, wish: boolean): VideoLike => ({
  liked: wish,
  count: Math.max(0, count + Number(wish) - Number(liked)),
});

export function createVideoLikes() {
  const known = new Map<string, Known>();
  const listeners = new Set<() => void>();
  /** Counts answers, to tell which of two is the newer one. */
  let clock = 0;
  const tell = () => {
    for (const listener of listeners) {
      listener();
    }
  };
  const answer = (video: Known, answered: VideoLike, shown: VideoLike) => {
    clock += 1;
    Object.assign(video, { answered, shown, heardAt: clock });
    tell();
  };

  return {
    /** The same object until it changes. Nothing for a video that was never tapped: then its own like is right. */
    get: (id: string): VideoLike | undefined => known.get(id)?.shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /**
     * Shows the wish at once and tells the server with `cast`, which answers how it stands. One request at a time:
     * what they wish meanwhile waits, and only the last of it is sent, if it still is something else. Rejects when
     * the wish was lost, and then it shows what the server said last.
     */
    async wish(id: string, wish: boolean, from: VideoLike, cast: (wish: boolean) => Promise<VideoLike>) {
      const video = known.get(id) ?? { shown: from, answered: from, isSending: false, heardAt: clock };
      if (video.shown.liked === wish) {
        return;
      }
      known.set(id, video);
      video.shown = withWish(video.answered, wish);
      tell();
      if (video.isSending) {
        return;
      }
      video.isSending = true;
      try {
        while (video.shown.liked !== video.answered.liked) {
          const sent = video.shown.liked;
          const answered = await cast(sent);
          if (known.get(id) !== video) {
            return;
          }
          const { liked } = video.shown;
          // Without a newer wish the server has the last word, also when that is not what they asked for.
          answer(video, answered, liked === sent ? answered : withWish(answered, liked));
        }
      } catch (error) {
        if (known.get(id) !== video) {
          return;
        }
        const { shown, answered } = video;
        answer(video, answered, answered);
        // They changed their mind while it was failing, so nothing they still want was lost.
        if (shown.liked !== answered.liked) {
          throw error;
        }
      } finally {
        video.isSending = false;
      }
    },

    /** The moment to give to `hear`, taken when a list is asked for. */
    now: () => clock,
    /** What a list says. One that was asked for before the last answer here is older news, and changes nothing. */
    hear(rows: readonly { id: string; likeCount: number; viewerLiked: boolean }[], askedAt: number) {
      for (const { id, likeCount: count, viewerLiked: liked } of rows) {
        const video = known.get(id);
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

export const videoLikes = createVideoLikes();
