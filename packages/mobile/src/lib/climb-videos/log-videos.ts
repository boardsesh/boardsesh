import type { Attempt } from '../attempts/types';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import type { PostView } from '../video-post/post-views';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { isHidden } from './gone-videos';
import type { PostFate } from './post-fates';
import { shownPost, shownRow, type ShownVideo } from './shown-video';

/** One video of a log: posted, or an attempt that only its climber has. */
export type LogVideo =
  | { kind: 'posted'; video: ShownVideo }
  /** `isPrivate` is false for one that was posted, until the server says that the post is gone. */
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
  /**
   * There is a saved attempt on this log that is left out here: its post is on another log, or nobody can say yet
   * where it is. My attempts has it.
   */
  hasUncounted: boolean;
  /** Who can watch the posted ones, for their own climber. Null when nobody said, or when their logs differ. */
  audience: PrivacyAudience | null;
};

type VideosToJoin = {
  /** What the server has on the logs of this row, in any order. */
  rows: readonly ClimbVideo[];
  /** How many more it has than it sent. It sends ten for each log. */
  notSent?: number;
  /** The logs of this row. */
  logs: readonly string[];
  /** The server's list is in, and names the log of each video. Until then an attempt stands for its own post. */
  isAnswered: boolean;
  /** Their saved attempts. Only for the climber's own logs. */
  clips?: readonly Attempt[];
  /** What a post is called now, by an old id that an attempt may still go by. */
  names?: ReadonlyMap<string, string>;
  /** This phone's queue. One of a saved attempt is on the log of that attempt. */
  posts?: readonly PostView[];
  /** What became of the posts that are not in `rows`, as far as anybody knows. */
  fates?: readonly PostFate[];
  gone: ReadonlySet<string>;
  isOwn: boolean;
  audience?: PrivacyAudience | null;
};

const NO_CLIPS: readonly Attempt[] = [];
const NO_NAMES: ReadonlyMap<string, string> = new Map();
const NO_POSTS: readonly PostView[] = [];
const NO_FATES: readonly PostFate[] = [];
const PEEKING = 2;

/** The video a saved attempt was posted as, by the id that it has now. */
export const postOf = ({ postId }: Pick<Attempt, 'postId'>, names: ReadonlyMap<string, string>): string | null =>
  postId === null ? null : (names.get(postId) ?? postId);

/** A video next to a log is by the climber of that log, or it is not shown there. */
export const isBy = ({ climber }: ClimbVideo, userId: string | null): boolean => climber.id === userId;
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
  logs,
  isAnswered,
  clips = NO_CLIPS,
  names = NO_NAMES,
  posts = NO_POSTS,
  fates = NO_FATES,
  gone,
  isOwn,
  audience = null,
}: VideosToJoin): LogVideos | null {
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const postById = new Map(posts.map((post) => [post.id, post]));
  // On one of these logs after all, past the end of the list. One that is on no log belongs with its attempt.
  const found = fates.flatMap((fate) => (fate.kind === 'there' && !rowById.has(fate.id) ? [fate.row] : []));
  const isHere = ({ logUuid }: ClimbVideo) => logUuid === null || (logUuid !== undefined && logs.includes(logUuid));
  const foundHere = found.filter(isHere);
  foundHere.forEach((row) => rowById.set(row.id, row));
  const elsewhere = new Set(found.filter((row) => !isHere(row)).map(({ id }) => id));
  // This phone's queue knows better about one that it is still sending.
  const isSending = (id: string) => postById.has(id) && postById.get(id)?.status.kind !== 'live';
  const removed = new Set(fates.flatMap(({ id, kind }) => (kind === 'gone' && !isSending(id) ? [id] : [])));

  const onlyHere = posts.filter(({ id }) => !rowById.has(id) && !elsewhere.has(id)).map((post) => shownPost(post));
  const onServer = [...rowById.values()].sort(newestFirst).map((row) => {
    const post = postById.get(row.id);
    return post ? shownPost(post, row) : shownRow(row);
  });
  const all = [...onlyHere.reverse(), ...onServer];
  const isGone = (video: ShownVideo) => isHidden(gone, video) || isDeleted(video) || removed.has(video.id);
  const goneIds = new Set([...gone, ...removed, ...all.filter(isGone).map(({ id }) => id)]);
  const shown = all.filter((video) => !isGone(video) && (isOwn || isLive(video)));
  const posted = [...shown.filter(isLive), ...shown.filter((video) => !isLive(video))];
  const postedIds = new Set(posted.map(({ id }) => id));

  const isIn = (videos: ReadonlySet<string>, clip: Attempt) => videos.has(postOf(clip, names) ?? '');
  const notPosted = isOwn ? clips.filter((clip) => !isIn(postedIds, clip)) : NO_CLIPS;
  const isPrivate = (clip: Attempt) => clip.postId === null || isIn(goneIds, clip);
  // Once the server has said what is on this log, a post that isn't there may be on another one. Its attempt must
  // not count on both, and nobody may read here that it is private.
  const saved = notPosted
    .filter((attempt) => isPrivate(attempt) || !isAnswered)
    .sort((left, right) => right.recordedAt - left.recordedAt);
  const [front, ...others]: LogVideo[] = [
    ...posted.map((video) => ({ kind: 'posted', video }) as const),
    ...saved.map((attempt) => ({ kind: 'saved', attempt, isPrivate: isPrivate(attempt) }) as const),
  ];
  if (!front) {
    return null;
  }
  return {
    front,
    behind: others.slice(0, PEEKING),
    posted,
    saved,
    total: 1 + others.length + (posted.length > 0 ? Math.max(0, notSent - foundHere.length) : 0),
    privateCount: saved.filter(isPrivate).length,
    hasUncounted: saved.length < notPosted.length,
    audience: isOwn && posted.length > 0 ? audience : null,
  };
}

/**
 * What a tap on the picture does. A private attempt never opens in the player for posted videos, and one on
 * its own plays at once. My attempts has every attempt of the log, also the ones that are not counted here.
 */
export function whatOpens({ saved, total, hasUncounted }: LogVideos): 'player' | 'attempts' | 'attempt' {
  if (hasUncounted) {
    return 'attempts';
  }
  if (saved.length === 0) {
    return 'player';
  }
  return total === 1 ? 'attempt' : 'attempts';
}
