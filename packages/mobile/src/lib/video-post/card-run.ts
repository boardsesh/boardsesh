// The videos that need the app to go up, for the system's card that keeps it running. One that the native uploader has
// (`native-upload.ts`) goes up by itself and has a notification of its own on Android, so it is no part of that card.
// Being made ready and being handed over still need the app. With `native-video-upload` off this is every video.

import type { PostsState } from './post-engine-io';
import { goesUpWithoutApp } from './post-queue';
import type { PostView, PostViews } from './post-views';
import { createPostingRun, type PostingRun } from './posting-now';
import type { VideoPost } from './video-post';
import { postViews, videoPosts } from './video-posts';

type Engine = { getState: () => PostsState; subscribe: (listener: () => void) => () => void };

export type CardRun = PostingRun & {
  views: () => readonly PostView[];
  /** The upload queue's own posts, for the bytes. */
  uploads: () => readonly VideoPost[];
};

export function createCardRun({ getState, subscribe }: Engine, views: Pick<PostViews, 'all'>): CardRun {
  let seen: readonly PostView[] = [];
  let kept: readonly PostView[] = [];
  let without = '';

  /** The same list for as long as nothing in it changed. */
  const all = () => {
    const now = views.all();
    const { posts, withNative } = getState();
    const alone = new Set(posts.filter((post) => goesUpWithoutApp(post, withNative)).map(({ id }) => id));
    const key = [...alone].join();
    if (now !== seen || key !== without) {
      const next = alone.size === 0 ? now : now.filter(({ id }) => !alone.has(id));
      const isSame = next.length === kept.length && next.every((view, index) => view === kept[index]);
      kept = isSame ? kept : next;
      seen = now;
      without = key;
    }
    return kept;
  };

  return {
    ...createPostingRun({ subscribe, views: { all } }),
    views: all,
    uploads() {
      const { posts, withNative } = getState();
      return posts.filter((post) => !goesUpWithoutApp(post, withNative));
    },
  };
}

export const cardRun = createCardRun(videoPosts, postViews);
