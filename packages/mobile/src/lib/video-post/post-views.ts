import type { PostsState } from './post-engine-io';
import { statusOf, type PostStatus } from './post-queue';
import type { VideoPost } from './video-post';

/** One post as a screen shows it. */
export type PostView = Pick<VideoPost, 'id' | 'climb' | 'logUuid' | 'edit' | 'clipMs' | 'bytes' | 'isCut'> & {
  status: PostStatus;
  /** 0 to 99 for the upload, 100 once it is live. Never goes down. */
  percent: number;
  /** The app's copy of the picked video: for its first frame, and for Instagram. */
  uri: string;
};

export type PostViews = {
  /** Every video in the queue, whatever its climb. */
  all: () => readonly PostView[];
  onClimb: (boardName: string, climbUuid: string) => readonly PostView[];
  byId: (id: string) => PostView | null;
};

export const NO_POSTS: readonly PostView[] = [];

const isSameStatus = (left: PostStatus, right: PostStatus) =>
  Object.entries({ ...left, ...right }).every(([key, value]) => Reflect.get(left, key) === value);

/**
 * Turns the engine's state into views, and hands out the same object for as long as nothing in it
 * changed. So a card draws again for its own percentage and for nothing else.
 */
export function createPostViews(getState: () => PostsState, uriOf: (post: VideoPost) => string): PostViews {
  let seen: PostsState | null = null;
  let made = new Map<string, { post: VideoPost; view: PostView }>();
  const lists = new Map<string, readonly PostView[]>();

  const read = () => {
    const state = getState();
    if (state === seen) {
      return made;
    }
    const next: typeof made = new Map();
    for (const post of state.posts) {
      const status = statusOf(post, state.posts, state);
      if (!status) {
        continue;
      }
      const before = made.get(post.id);
      if (before?.post === post && isSameStatus(before.view.status, status)) {
        next.set(post.id, before);
        continue;
      }
      const { id, climb, logUuid, edit, clipMs, bytes, isCut } = post;
      const percent = status.kind === 'live' ? 100 : post.percent;
      const view = { id, climb, logUuid, edit, clipMs, bytes, isCut, status, percent, uri: uriOf(post) };
      next.set(id, { post, view });
    }
    seen = state;
    made = next;
    return made;
  };

  const list = (key: string, belongs: (view: PostView) => boolean) => {
    const now = [...read().values()].flatMap(({ view }) => (belongs(view) ? [view] : []));
    const before = lists.get(key) ?? NO_POSTS;
    if (now.length === before.length && now.every((view, index) => view === before[index])) {
      return before;
    }
    lists.set(key, now);
    return now;
  };

  return {
    all: () => list('', () => true),
    byId: (id) => read().get(id)?.view ?? null,
    onClimb: (boardName, climbUuid) =>
      list(`${boardName}:${climbUuid}`, ({ climb }) => climb.boardName === boardName && climb.uuid === climbUuid),
  };
}
