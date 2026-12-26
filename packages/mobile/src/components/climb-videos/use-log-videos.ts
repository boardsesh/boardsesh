import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { LOG_EXTRAS_VIDEO_LIMIT } from '@boardsesh/shared-schema';
import { useStoreList } from '../../hooks/use-store-list';
import { logClips } from '../../lib/attempts/log-clips';
import { goneVideos, isHidden } from '../../lib/climb-videos/gone-videos';
import { logExtras, type LogExtras } from '../../lib/climb-videos/log-extras';
import { isBy, joinLogVideos, postOf, type LogVideos } from '../../lib/climb-videos/log-videos';
import { postFates } from '../../lib/climb-videos/post-fates';
import { shownRow } from '../../lib/climb-videos/shown-video';
import { logUuidRefusal } from '../../lib/climb-videos/server-refuses';
import { useLogbookViewOptions } from '../../lib/logbook-view-options';
import type { ClimbVideo } from '../../lib/video-post/climb-video-requests';
import type { PostView } from '../../lib/video-post/post-views';
import { postViews } from '../../lib/video-post/video-posts';
import { useClimbVideoAccess } from '../video-post/use-climb-video-access';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { useHostedOnClimb } from './use-hosted-on-climb';
import { useLogExtras } from './use-log-extras';
import { toPosts, usePostFates, usePostNames } from './use-post-fates';
import { useRowLogs } from './use-row-logs';

/**
 * Which pictures the rows of a logbook have. `saved`: only the climber's own attempts, for one who can't watch
 * posted videos. `off`: none, and then nothing is asked for and no room is kept.
 */
export type LogPictures = 'off' | 'saved' | 'all';

export function useLogPictures(viewerIsOwner: boolean): LogPictures {
  const { canWatch } = useClimbVideoAccess();
  const [{ videos }] = useLogbookViewOptions();
  if (!videos) {
    return 'off';
  }
  if (canWatch) {
    return 'all';
  }
  return viewerIsOwner ? 'saved' : 'off';
}

const NO_ROWS: readonly ClimbVideo[] = [];
const never = () => () => {};

/**
 * How many videos of a log are past the end of its list. Only a full list can have an end: for the climber the
 * count also has videos that no row shows, such as those on a hidden copy of the log.
 */
const leftOut = ({ videoCount, videos }: LogExtras) =>
  videos.length < LOG_EXTRAS_VIDEO_LIMIT ? 0 : Math.max(0, videoCount - videos.length);

type FromServer = {
  rows: readonly ClimbVideo[];
  notSent?: number;
  isAnswered: boolean;
  /** Of the logs with a posted video on them. */
  audience: PrivacyAudience | null;
};

/**
 * The queue keeps a post until the app restarts, and it can go to another log meanwhile. So the server's word on
 * where it is comes first. Null when neither has one.
 */
function logOfPost({ id, logUuid }: PostView): string | null {
  const fate = postFates.get(id);
  return (fate?.kind === 'there' ? fate.row.logUuid : null) ?? logUuid;
}

/** What the server says, with what this phone knows: saved attempts, videos on their way, and what was deleted. */
function useJoined(
  logs: readonly string[],
  { rows, notSent, isAnswered, audience }: FromServer,
  { isOwn, isOn }: { isOwn: boolean; isOn: boolean },
): LogVideos | null {
  const isMine = isOwn && isOn;
  const clips = useStoreList(isMine ? logClips.subscribe : never, () =>
    isMine ? logs.flatMap((uuid) => logClips.of(uuid)) : [],
  );
  const names = usePostNames();
  const ids = useMemo(
    () => new Set([...rows.map(({ id }) => id), ...clips.flatMap((clip) => postOf(clip, names) ?? [])]),
    [rows, clips, names],
  );
  // The one place that says which posts of the queue are of this row: by their id, or by the log they are on.
  const isOfThisRow = (post: PostView) => {
    const log = logOfPost(post);
    return ids.has(post.id) || (log !== null && logs.includes(log));
  };
  const posts = useStoreList(isMine ? toPosts : never, () => (isMine ? postViews.all().filter(isOfThisRow) : []));
  const missing = useMemo(() => {
    const inRows = new Set(rows.map(({ id }) => id));
    return [...new Set([...ids, ...posts.map(({ id }) => id)])].filter((id) => !inRows.has(id));
  }, [rows, ids, posts]);
  const gone = useSyncExternalStore(goneVideos.subscribe, goneVideos.get, goneVideos.get);
  const fates = usePostFates(missing, isMine && isAnswered);
  return useMemo(
    () => joinLogVideos({ rows, notSent, logs, isAnswered, clips, names, posts, fates, gone, isOwn, audience }),
    [rows, notSent, logs, isAnswered, clips, names, posts, fates, gone, isOwn, audience],
  );
}

/** One word for all of them, or none: two logs behind one row can each have their own. */
function sharedAudience(extras: readonly (LogExtras | undefined)[]): PrivacyAudience | null {
  const audiences = new Set(extras.map((each) => each?.audience ?? null));
  return audiences.size === 1 ? [...audiences][0] : null;
}

/**
 * The videos of one row of a logbook. It asks for nothing itself: the list does that for a page of rows at
 * once (`useLogExtras`).
 */
export function useLogbookRowVideos(
  ascent: LogbookGroupUnit,
  { isOwn, pictures }: { isOwn: boolean; pictures: LogPictures },
): LogVideos | null {
  const logs = useRowLogs(ascent, pictures !== 'off');
  const isAsked = pictures === 'all';
  const subscribe = useCallback((listener: () => void) => logExtras.subscribe(logs, listener), [logs]);
  const extras = useStoreList(subscribe, () => (isAsked ? logs.flatMap((uuid) => logExtras.get(uuid) ?? []) : []));
  const fromServer = useMemo(
    () => ({
      rows: extras.flatMap(({ videos }) => videos),
      notSent: extras.reduce((sum, each) => sum + leftOut(each), 0),
      isAnswered: isAsked && extras.length === logs.length,
      audience: sharedAudience(extras.filter(({ videos }) => videos.length > 0)),
    }),
    [extras, isAsked, logs],
  );
  return useJoined(logs, fromServer, { isOwn, isOn: pictures !== 'off' });
}

/** The posted videos of a climb by the log they are on. */
export type VideosByLog = { byLog: ReadonlyMap<string, readonly ClimbVideo[]>; isAnswered: boolean };

/**
 * It is the climb's list of videos, which the player asks for anyway. Only a climber with a video of their own on
 * the climb asks for more: who can watch it, for all of their logs here at once.
 */
export function useVideosByLog(boardName: string, climbUuid: string, enabled: boolean): VideosByLog {
  const { rows, canWatch, isKnown } = useHostedOnClimb(boardName, climbUuid, enabled);
  const gone = useSyncExternalStore(goneVideos.subscribe, goneVideos.get, goneVideos.get);
  const ownLogs = useMemo(
    () => [...new Set(rows.flatMap(({ isMine, logUuid }) => (isMine && logUuid ? [logUuid] : [])))],
    [rows],
  );
  useLogExtras(ownLogs, enabled && canWatch && ownLogs.length > 0);
  return useMemo(() => {
    const byLog = new Map<string, readonly ClimbVideo[]>();
    for (const row of rows) {
      if (row.logUuid && !isHidden(gone, shownRow(row))) {
        byLog.set(row.logUuid, [...(byLog.get(row.logUuid) ?? []), row]);
      }
    }
    // An answer without the names of the logs can still be on screen after that server was replaced. It says
    // nothing about which video is on which log.
    const isNamed = !logUuidRefusal.wasRefused() && rows.every(({ logUuid }) => logUuid !== undefined);
    return { byLog, isAnswered: canWatch && isKnown && isNamed };
  }, [rows, canWatch, isKnown, gone]);
}

/** The videos of one log in the climb's own player. */
export function useClimbLogVideos(
  log: { uuid: string; userId: string | null },
  { byLog, isAnswered }: VideosByLog,
  isOwn: boolean,
): LogVideos | null {
  const { uuid, userId } = log;
  const logs = useMemo(() => [uuid], [uuid]);
  const found = byLog.get(uuid) ?? NO_ROWS;
  const subscribe = useCallback((listener: () => void) => logExtras.subscribe(logs, listener), [logs]);
  const readAudience = () => (isOwn ? (logExtras.get(uuid)?.audience ?? null) : null);
  const audience = useSyncExternalStore(subscribe, readAudience, readAudience);
  // The server doesn't name the log of a climber who goes unnamed on this wall. This is the second lock on
  // that door: a video next to somebody's log is always by the climber of that log.
  const rows = useMemo(() => (isOwn ? found : found.filter((row) => isBy(row, userId))), [found, isOwn, userId]);
  return useJoined(logs, { rows, isAnswered, audience }, { isOwn, isOn: true });
}
