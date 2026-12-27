import type { Attempt } from '../../lib/attempts/types';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import type { RestOfList } from './use-video-list';

/**
 * One video of the climber's own: posted, or an attempt that only they have. An attempt never passes for a post: a
 * post has an id on the server, and people who like it. `seeAttempts` opens Your videos for the log it is on. A
 * posted video only has it for an attempt that is on no page. It is null when closing the player is enough.
 */
export type OwnPage =
  | { kind: 'posted'; video: ShownVideo; seeAttempts: (() => void) | null }
  | { kind: 'attempt'; attempt: Attempt; seeAttempts: (() => void) | null };

export type OwnVideos = {
  /** What they were given keeps its place. More only comes after it. */
  pages: readonly OwnPage[];
  /** `paused`: a few pages of logs had no video, and it only looks further when they ask. */
  rest: RestOfList | 'paused';
  /** The next page may be asked for now. */
  canLoad: boolean;
};

export type OwnVideoList = {
  /** Whose library the attempts are in. Null when there are none, because it isn't open. */
  owner: string | null;
  /** The page of the video that they tapped. */
  start: number;
  /** The same object until something in it changes. */
  now: () => OwnVideos;
  subscribe: (listener: () => void) => () => void;
  /** The next page, or the one that failed again. */
  loadMore: () => void;
};

export const keyOfOwn = (page: OwnPage): string =>
  page.kind === 'posted' ? page.video.id : `attempt-${page.attempt.id}`;

export const attemptPages = (attempts: readonly Attempt[], seeAttempts: (() => void) | null): readonly OwnPage[] =>
  attempts.map((attempt) => ({ kind: 'attempt', attempt, seeAttempts }));

/** A video is in the list once, however many logs name it. A page that can't tell two of them apart would break. */
export function onceEach(pages: readonly OwnPage[], before: readonly OwnPage[] = []): readonly OwnPage[] {
  const known = new Set(before.map(keyOfOwn));
  const posts = new Set([...before, ...pages].flatMap((page) => (page.kind === 'posted' ? page.video.id : [])));
  return pages.filter((page) => {
    const key = keyOfOwn(page);
    const isNew = !known.has(key);
    known.add(key);
    // Of an attempt and its own post, the post is the video.
    return isNew && (page.kind === 'posted' || !posts.has(page.attempt.postId ?? ''));
  });
}

/** A list with a voice: whoever fills it says `become`, and the player hears it. */
export function ownVideoStore(first: OwnVideos) {
  const listeners = new Set<() => void>();
  let held = first;
  return {
    now: () => held,
    become: (next: OwnVideos) => {
      held = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** All there is, as from Your videos. */
export function fixedVideos(owner: string, pages: readonly OwnPage[]): OwnVideoList {
  const { now, subscribe } = ownVideoStore({ pages, rest: 'all', canLoad: false });
  return { owner, start: 0, now, subscribe, loadMore: () => {} };
}
