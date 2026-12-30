// The browser app posts no videos: it has no folder to keep one in and no way to upload in parts.

import { PostNotQueued, type PostEngine } from './post-engine-io';
import { createPostViews } from './post-views';
import type { Leftover } from './post-jobs';
import type { VideoPosts } from './posts-with-jobs';

const state: ReturnType<PostEngine['getState']> = {
  posts: [],
  phone: { online: true, metered: false, front: true, keptRunning: false },
  systemCarriesOn: false,
  sending: { id: null, allHandedOver: false },
  withNative: new Map(),
  waitingToRetry: new Set(),
  pausedWhileAway: new Set(),
};

// One list for good: `ResumePosts` reads it as a store snapshot, and a new one on each read draws again without end.
const NOTHING_LEFT: readonly Leftover[] = [];

export const videoPosts: VideoPosts = {
  add() {},
  isPosting: () => false,
  leftovers: () => NOTHING_LEFT,
  resume() {},
  giveUp() {},
  setOwner() {},
  post: () => Promise.reject(new PostNotQueued('signed-out')),
  tryAgain: (id) => id,
  discard() {},
  chooseData() {},
  linked() {},
  getState: () => state,
  subscribe: () => () => {},
};

export const postViews = createPostViews(videoPosts.getState, () => '');
