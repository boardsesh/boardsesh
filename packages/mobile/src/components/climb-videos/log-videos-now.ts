import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { LOG_EXTRAS_VIDEO_LIMIT } from '@boardsesh/shared-schema';
import { logClips } from '../../lib/attempts/log-clips';
import type { Attempt } from '../../lib/attempts/types';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { logExtras, type LogExtras } from '../../lib/climb-videos/log-extras';
import { joinLogVideos, postOf, type LogVideos } from '../../lib/climb-videos/log-videos';
import { postFates } from '../../lib/climb-videos/post-fates';
import type { ClimbVideo } from '../../lib/video-post/climb-video-requests';
import type { PostView } from '../../lib/video-post/post-views';
import { postViews } from '../../lib/video-post/video-posts';

// The videos of a log, read once. The rows on screen have the same answers from `use-log-videos.ts`, which listens.

export type FromServer = {
  rows: readonly ClimbVideo[];
  notSent?: number;
  isAnswered: boolean;
  /** Of the logs with a posted video on them. */
  audience: PrivacyAudience | null;
};

/**
 * How many videos of a log are past the end of its list. Only a full list can have an end: for the climber the
 * count also has videos that no row shows, such as those on a hidden copy of the log.
 */
const leftOut = ({ videoCount, videos }: LogExtras) =>
  videos.length < LOG_EXTRAS_VIDEO_LIMIT ? 0 : Math.max(0, videoCount - videos.length);

/** One word for all of them, or none: two logs behind one row can each have their own. */
function sharedAudience(extras: readonly (LogExtras | undefined)[]): PrivacyAudience | null {
  const audiences = new Set(extras.map((each) => each?.audience ?? null));
  return audiences.size === 1 ? [...audiences][0] : null;
}

/** What the server said about the logs of one row, as one answer. */
export const serverSays = (extras: readonly LogExtras[], logCount: number, isAsked: boolean): FromServer => ({
  rows: extras.flatMap(({ videos }) => videos),
  notSent: extras.reduce((sum, each) => sum + leftOut(each), 0),
  isAnswered: isAsked && extras.length === logCount,
  audience: sharedAudience(extras.filter(({ videos }) => videos.length > 0)),
});

/**
 * The queue keeps a post until the app restarts, and it can go to another log meanwhile. So the server's word on
 * where it is comes first. Null when neither has one.
 */
function logOfPost({ id, logUuid }: PostView): string | null {
  const fate = postFates.get(id);
  return (fate?.kind === 'there' ? fate.row.logUuid : null) ?? logUuid;
}

/** The videos that these rows and attempts stand for, by id. */
export const idsOf = (
  rows: readonly ClimbVideo[],
  clips: readonly Attempt[],
  names: ReadonlyMap<string, string>,
): ReadonlySet<string> => new Set([...rows.map(({ id }) => id), ...clips.flatMap((clip) => postOf(clip, names) ?? [])]);

/** The one place that says which posts of the queue are of a row: by their id, or by the log they are on. */
export const postsOfRow = (ids: ReadonlySet<string>, logs: readonly string[]): readonly PostView[] =>
  postViews.all().filter((post) => {
    const log = logOfPost(post);
    return ids.has(post.id) || (log !== null && logs.includes(log));
  });

/** Those that the server's list should have and doesn't. */
export function missingFrom(rows: readonly ClimbVideo[], ids: ReadonlySet<string>, posts: readonly PostView[]) {
  const inRows = new Set(rows.map(({ id }) => id));
  return [...new Set([...ids, ...posts.map(({ id }) => id)])].filter((id) => !inRows.has(id));
}

/** The climber's own videos on these logs. Asks nothing: a row on screen does that. */
export function ownVideosNow(
  logs: readonly string[],
  { rows, notSent, isAnswered, audience }: FromServer,
): LogVideos | null {
  const clips = logs.flatMap((uuid) => logClips.of(uuid));
  const names = postFates.names();
  const ids = idsOf(rows, clips, names);
  const posts = postsOfRow(ids, logs);
  const fates = isAnswered ? missingFrom(rows, ids, posts).flatMap((id) => postFates.get(id) ?? []) : [];
  const gone = goneVideos.get();
  return joinLogVideos({
    rows,
    notSent,
    logs,
    isAnswered,
    clips,
    names,
    posts,
    fates,
    gone,
    isOwn: true,
    audience,
  });
}

/** The same for a row of the logbook, which goes by what the server said about each log. */
export const ownRowVideosNow = (logs: readonly string[], isAsked: boolean): LogVideos | null =>
  ownVideosNow(
    logs,
    serverSays(isAsked ? logs.flatMap((uuid) => logExtras.get(uuid) ?? []) : [], logs.length, isAsked),
  );
