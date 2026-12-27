import type { Archive } from '../../lib/attempts/archive';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { joinLogVideos, postOf, type LogVideos } from '../../lib/climb-videos/log-videos';
import { postFates } from '../../lib/climb-videos/post-fates';
import { postViews } from '../../lib/video-post/video-posts';
import type { Attempt } from '../../lib/attempts/types';
import { attemptPages, onceEach, ownVideoStore, type OwnPage, type OwnVideoList } from '../video-player/own-videos';
import { missingFrom, ownVideosNow } from './log-videos-now';
import { ownPages, pagesAfter } from './own-pages';
import type { VideosByLog } from './use-log-videos';

const AT_A_TIME = 100;
const NO_ROWS = [] as const;

/** Every saved attempt of a climb, at any angle and either way round, newest first: the list of Your videos. */
async function attemptsOf(archive: Archive, climb: { boardName: string; climbUuid: string }) {
  const found: Attempt[] = [];
  for (;;) {
    const page = await archive.list({ ...climb, limit: AT_A_TIME, offset: found.length });
    found.push(...page);
    if (page.length < AT_A_TIME) {
      return found;
    }
  }
}

type ClimbVideos = {
  archive: Archive | null;
  climb: { boardName: string; climbUuid: string };
  /** Their logs of the climb, in the order of the drawer's own logbook. */
  logs: readonly string[];
  source: VideosByLog;
  tapped: string;
  /** What the picture that they tapped stands for. */
  videos: LogVideos;
  /** Opens Your videos for a log, or for the climb without one. */
  seeAttempts: (logUuid: string | null) => (() => void) | null;
};

/** For an answer that never comes, as without a signal. The last page has a spinner until then. */
const WITHIN_MS = 10_000;

export type ClimbVideoList = OwnVideoList & {
  /** What the server says is posted on the climb, for when the player was open before it had. */
  hear: (source: VideosByLog) => void;
};

/**
 * All of the climber's own videos of one climb, for its own drawer: log by log, and then what is on no log there. It
 * never goes on to another climb. What comes in once the player is open goes at the end, so nothing moves.
 */
export function climbVideos({
  archive,
  climb,
  logs,
  source,
  tapped,
  videos,
  seeAttempts,
}: ClimbVideos): ClimbVideoList {
  const pagesOf = (log: string, { byLog, isAnswered }: VideosByLog) =>
    ownPages(ownVideosNow([log], { rows: byLog.get(log) ?? NO_ROWS, isAnswered, audience: null }), seeAttempts(log));
  /** Posted videos on no log there, and those that this phone still sends. */
  const looseOf = ({ own, isAnswered }: VideosByLog) => {
    const posts = postViews.onClimb(climb.boardName, climb.climbUuid);
    const fates = missingFrom(own, new Set(), posts).flatMap((id) => postFates.get(id) ?? []);
    const gone = goneVideos.get();
    return ownPages(joinLogVideos({ rows: own, logs: [], isAnswered, posts, fates, gone, isOwn: true }), null);
  };
  // A log that was saved a moment ago may not be in their logbook yet.
  const all = logs.includes(tapped) ? logs : [tapped, ...logs];
  const at = all.indexOf(tapped);
  const opened = ownPages(videos, seeAttempts(tapped));
  const pagesNow = (log: string) => pagesOf(log, source);
  const before = onceEach(all.slice(0, at).flatMap(pagesNow)).filter((page) => onceEach([page], opened).length > 0);
  const known = [...before, ...opened];
  const onLogs = [...known, ...onceEach(all.slice(at + 1).flatMap(pagesNow), known)];

  let pages: readonly OwnPage[] = [...onLogs, ...onceEach(looseOf(source), onLogs)];
  /** Null until the archive was read. */
  let attempts: readonly Attempt[] | null = archive ? null : [];
  let hasAllAttempts = false;
  let hasAnswer = source.isComing !== true;
  let isWaiting = !hasAnswer;

  const add = (found: readonly OwnPage[]) => {
    pages = [...pages, ...pagesAfter(pages, found)];
  };
  const next = () => {
    const names = postFates.names();
    const postIds = new Set(pages.flatMap((page) => (page.kind === 'posted' ? page.video.id : [])));
    // One that was posted waits for its post, which has the likes and the comments.
    const ready = (attempts ?? []).filter(
      (attempt) => (attempt.postId === null || !isWaiting) && !postIds.has(postOf(attempt, names) ?? ''),
    );
    add(attemptPages(ready, seeAttempts(null)));
    if (hasAllAttempts && !isWaiting) {
      // Every attempt of the climb is on a page now, so nothing is left that only Your videos has.
      pages = pages.map((page): OwnPage => (page.kind === 'posted' ? { ...page, seeAttempts: null } : page));
    }
    return { pages, rest: attempts && !isWaiting ? 'all' : 'coming', canLoad: false } as const;
  };
  const { now, subscribe, become } = ownVideoStore(next());

  const stopWaiting = () => {
    isWaiting = false;
    become(next());
  };
  const timer = isWaiting ? setTimeout(stopWaiting, WITHIN_MS) : undefined;
  const hear = (answer: VideosByLog) => {
    if (hasAnswer || answer.isComing) {
      return;
    }
    hasAnswer = true;
    clearTimeout(timer);
    const found = [...all.flatMap((log) => pagesOf(log, answer)), ...looseOf(answer)];
    add(found.filter(({ kind }) => kind === 'posted'));
    stopWaiting();
  };
  if (archive) {
    void attemptsOf(archive, climb)
      .then((found) => {
        attempts = found;
        hasAllAttempts = true;
      })
      // Then Your videos stays in the ⋯ of a log that has more than is shown here.
      .catch(() => {
        attempts = [];
      })
      .then(() => become(next()));
  }
  return { owner: archive?.owner ?? null, start: before.length, now, subscribe, loadMore: () => {}, hear };
}
