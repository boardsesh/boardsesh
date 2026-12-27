import type { Archive } from '../../lib/attempts/archive';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { joinLogVideos, postOf, type LogVideos } from '../../lib/climb-videos/log-videos';
import { postFates } from '../../lib/climb-videos/post-fates';
import { postViews } from '../../lib/video-post/video-posts';
import type { Attempt } from '../../lib/attempts/types';
import { attemptPages, onceEach, ownVideoStore, type OwnPage, type OwnVideoList } from '../video-player/own-videos';
import { missingFrom, ownVideosNow } from './log-videos-now';
import { ownPages } from './own-pages';
import type { VideosByLog } from './use-log-videos';

const AT_A_TIME = 100;
const NO_ROWS = [] as const;

/** Every saved attempt of a climb, at any angle and either way round, newest first: the list of My attempts. */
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
  /** Opens My attempts for a log, or for the climb without one. */
  seeAttempts: (logUuid: string | null) => (() => void) | null;
};

/**
 * All of the climber's own videos of one climb, for its own drawer: log by log, and then what is on no log there. It
 * never goes on to another climb.
 */
export function climbVideos({ archive, climb, logs, source, tapped, videos, seeAttempts }: ClimbVideos): OwnVideoList {
  const { byLog, own, isAnswered } = source;
  const pagesOf = (log: string) =>
    ownPages(ownVideosNow([log], { rows: byLog.get(log) ?? NO_ROWS, isAnswered, audience: null }), seeAttempts(log));
  // A log that was saved a moment ago may not be in their logbook yet.
  const all = logs.includes(tapped) ? logs : [tapped, ...logs];
  const at = all.indexOf(tapped);
  const opened = ownPages(videos, seeAttempts(tapped));
  const before = onceEach(all.slice(0, at).flatMap(pagesOf)).filter((page) => onceEach([page], opened).length > 0);
  const known = [...before, ...opened];
  const onLogs = [...known, ...onceEach(all.slice(at + 1).flatMap(pagesOf), known)];

  // Posted videos on no log there, and those that this phone still sends.
  const { boardName, climbUuid } = climb;
  const posts = postViews.onClimb(boardName, climbUuid);
  const fates = missingFrom(own, new Set(), posts).flatMap((id) => postFates.get(id) ?? []);
  const gone = goneVideos.get();
  const loose = ownPages(joinLogVideos({ rows: own, logs: [], isAnswered, posts, fates, gone, isOwn: true }), null);
  const posted = [...onLogs, ...onceEach(loose, onLogs)];

  const store = ownVideoStore({ pages: posted, rest: archive ? 'coming' : 'all', canLoad: false });
  const { now, subscribe, become } = store;
  const list = { owner: archive?.owner ?? null, start: before.length, now, subscribe, loadMore: () => {} };
  if (!archive) {
    return list;
  }
  const names = postFates.names();
  const postIds = new Set(posted.flatMap((page) => (page.kind === 'posted' ? page.video.id : [])));
  void attemptsOf(archive, climb)
    .then((attempts) => {
      const rest = attempts.filter((attempt) => !postIds.has(postOf(attempt, names) ?? ''));
      // Every attempt of the climb is on a page now, so nothing is left that only My attempts has.
      const pages = posted.map((page): OwnPage => (page.kind === 'posted' ? { ...page, seeAttempts: null } : page));
      const added = onceEach(attemptPages(rest, seeAttempts(null)), pages);
      become({ pages: [...pages, ...added], rest: 'all', canLoad: false });
    })
    // Then My attempts stays in the ⋯ of a log that has more than is shown here.
    .catch(() => become({ pages: posted, rest: 'all', canLoad: false }));
  return list;
}
