import type { Attempt } from '../attempts/types';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import type { PostView } from '../video-post/post-views';
import { isHidden } from './gone-videos';
import { shownPost, shownRow, type ShownVideo } from './shown-video';

/** One video of a log: posted, or an attempt that only its climber has. */
export type LogVideo =
  | { kind: 'posted'; video: ShownVideo }
  /** `isPrivate` is false for one that was posted, while nobody can say how that is going. */
  | { kind: 'saved'; attempt: Attempt; isPrivate: boolean };

/** What the picture on a row stands for. */
export type LogVideos = {
  /** The one that is drawn. */
  front: LogVideo;
  /** What peeks out behind it, two at most. */
  behind: readonly LogVideo[];
  /** Live ones first, each part newest first. */
  posted: readonly ShownVideo[];
  saved: readonly Attempt[];
  total: number;
  privateCount: number;
};

type VideosToJoin = {
  /** What the server has on the logs of this row, in any order. */
  rows: readonly ClimbVideo[];
  /** How many more it has than it sent. It sends ten for each log. */
  notSent?: number;
  /** The server's list is in. Until then a posted attempt can't be told from a private one. */
  isAnswered: boolean;
  /** Their saved attempts. Only for the climber's own logs. */
  clips?: readonly Attempt[];
  /** This phone's queue. One of a saved attempt is on the log of that attempt. */
  posts?: readonly PostView[];
  gone: ReadonlySet<string>;
  isOwn: boolean;
};

const NO_CLIPS: readonly Attempt[] = [];
const NO_POSTS: readonly PostView[] = [];
const PEEKING = 2;

const isLive = ({ stage }: ShownVideo) => stage.kind === 'live';
const isDeleted = ({ stage }: ShownVideo) => stage.kind === 'failed' && stage.reason === 'removed';
/** ISO dates of the server: the later one is the larger text. */
const newestFirst = (left: ClimbVideo, right: ClimbVideo) =>
  Number(right.postedAt > left.postedAt) - Number(right.postedAt < left.postedAt);

/**
 * The videos of one log, or of all logs behind one row, each counted once: a saved attempt that is also
 * posted is the posted video. Null when there is nothing to show.
 */
export function joinLogVideos({
  rows,
  notSent = 0,
  isAnswered,
  clips = NO_CLIPS,
  posts = NO_POSTS,
  gone,
  isOwn,
}: VideosToJoin): LogVideos | null {
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const postById = new Map(posts.map((post) => [post.id, post]));
  const onlyHere = posts.filter(({ id }) => !rowById.has(id)).map((post) => shownPost(post));
  const onServer = [...rowById.values()].sort(newestFirst).map((row) => {
    const post = postById.get(row.id);
    return post ? shownPost(post, row) : shownRow(row);
  });
  const shown = [...onlyHere.reverse(), ...onServer].filter(
    (video) => !isHidden(gone, video) && !isDeleted(video) && (isOwn || isLive(video)),
  );
  const posted = [...shown.filter(isLive), ...shown.filter((video) => !isLive(video))];
  const postedIds = new Set(posted.map(({ id }) => id));
  const saved = isOwn
    ? clips
        .filter(({ postId }) => postId === null || !postedIds.has(postId))
        .sort((left, right) => right.recordedAt - left.recordedAt)
    : [];
  const all: LogVideo[] = [
    ...posted.map((video) => ({ kind: 'posted', video }) as const),
    ...saved.map((attempt) => ({ kind: 'saved', attempt, isPrivate: attempt.postId === null || isAnswered }) as const),
  ];
  if (all.length === 0) {
    return null;
  }
  return {
    front: all[0],
    behind: all.slice(1, 1 + PEEKING),
    posted,
    saved,
    total: all.length + (posted.length > 0 ? notSent : 0),
    privateCount: all.filter((each) => each.kind === 'saved' && each.isPrivate).length,
  };
}

/**
 * What a tap on the picture does. A private attempt never opens in the player for posted videos, and one on
 * its own plays at once.
 */
export function whatOpens({ posted, saved, total }: LogVideos): 'player' | 'attempts' | 'attempt' {
  if (saved.length === 0) {
    return 'player';
  }
  return total === 1 && posted.length === 0 ? 'attempt' : 'attempts';
}
