import { isWaiting } from '../../lib/climb-videos/log-batches';
import { logExtras } from '../../lib/climb-videos/log-extras';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { logExtrasRefusal } from '../../lib/climb-videos/server-refuses';
import { onceEach, ownVideoStore, type OwnPage, type OwnVideoList } from '../video-player/own-videos';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { ownRowVideosNow } from './log-videos-now';
import { ownPages } from './own-pages';
import type { LogPictures } from './use-log-videos';
import { logsOf } from './use-row-logs';

/** A climber who films one session a year would otherwise load their whole logbook to see the next video. */
const PAGES_WITHOUT_A_VIDEO = 3;
/** What is posted on a page of logs is asked for apart from the logs. Without an answer by then, what is here has to do. */
const WITHIN_MS = 3_000;

type LogbookVideos<Entry extends LogbookGroupUnit> = {
  owner: string | null;
  /** The rows of the list, in its order. */
  rows: readonly Entry[];
  hasMore: boolean;
  /** The next page, as all of the rows. */
  loadMore: () => Promise<{ rows: readonly Entry[]; hasMore: boolean }>;
  pictures: LogPictures;
  tapped: Entry;
  /** What the picture that they tapped stands for. */
  videos: LogVideos;
  /** Opens My attempts for this row. Null while the library isn't open. */
  seeAttempts: (entry: Entry) => (() => void) | null;
};

/**
 * The climber's own videos in the order of their logbook, from the row they tapped. A row without a video is not in
 * it. Only rows after the last known one are added, so nothing moves under the finger.
 */
export function logbookVideos<Entry extends LogbookGroupUnit>({
  owner,
  rows,
  hasMore: hadMore,
  loadMore,
  pictures,
  tapped,
  videos,
  seeAttempts,
}: LogbookVideos<Entry>): OwnVideoList {
  const isAsked = pictures === 'all';
  const isSettled = (entry: Entry) =>
    !isAsked ||
    logExtrasRefusal.isRefused() ||
    logsOf(entry).every((uuid) => isWaiting(uuid) || logExtras.wasHeard(uuid));
  const pagesOf = (entry: Entry) => ownPages(ownRowVideosNow(logsOf(entry), isAsked), seeAttempts(entry));

  const at = rows.findIndex(({ uuid }) => uuid === tapped.uuid);
  const above = onceEach(rows.slice(0, Math.max(0, at)).flatMap(pagesOf));
  const first = ownPages(videos, seeAttempts(tapped));
  // All that is on the row they tapped, in case the picture was of one of its logs only.
  const opened = onceEach([...first, ...pagesOf(tapped)]);
  const before = above.filter((page) => onceEach([page], opened).length > 0);

  let pages: readonly OwnPage[] = [...before, ...opened];
  let waiting: readonly Entry[] = at === -1 ? [] : rows.slice(at + 1);
  let hasMore = at !== -1 && hadMore;
  let isLoading = false;
  const taken = new Set(rows.slice(0, at + 1).flatMap(logsOf));

  /** Takes the rows that the server had its say on, up to the first that it didn't. */
  const take = (isEnough = false) => {
    const until = isEnough ? -1 : waiting.findIndex((entry) => !isSettled(entry));
    const ready = until === -1 ? waiting : waiting.slice(0, until);
    waiting = waiting.slice(ready.length);
    for (const entry of ready) {
      logsOf(entry).forEach((uuid) => taken.add(uuid));
    }
    pages = [...pages, ...onceEach(ready.flatMap(pagesOf), pages)];
  };
  take();
  const { now, subscribe, become } = ownVideoStore({ pages, rest: 'all', canLoad: false });
  const isLeft = () => hasMore || waiting.length > 0;
  const tell = (rest: ReturnType<typeof now>['rest']) =>
    become({ pages, rest, canLoad: rest === 'coming' && !isLoading });

  const takeAll = async () => {
    take();
    if (waiting.length > 0) {
      await answersFor(() => waiting.every(isSettled));
      take(true);
    }
  };
  const load = async () => {
    if (isLoading || !isLeft()) {
      return;
    }
    isLoading = true;
    tell('coming');
    const had = pages.length;
    try {
      await takeAll();
      for (let turn = 0; turn < PAGES_WITHOUT_A_VIDEO && hasMore && pages.length === had; turn += 1) {
        const next = await loadMore();
        const last = next.rows.findLastIndex((entry) => logsOf(entry).some((uuid) => taken.has(uuid)));
        // Without any row that was here, it is another list by now.
        waiting = last === -1 ? [] : next.rows.slice(last + 1);
        hasMore = last !== -1 && next.hasMore;
        await takeAll();
      }
    } catch {
      isLoading = false;
      tell('failed');
      return;
    }
    isLoading = false;
    const rest = pages.length === had ? 'paused' : 'coming';
    tell(isLeft() ? rest : 'all');
  };

  tell(isLeft() ? 'coming' : 'all');
  return { owner, start: before.length, now, subscribe, loadMore: () => void load() };
}

/** Waits for the server, but not for long. */
function answersFor(isThere: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    let stop = () => {};
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, WITHIN_MS);
    stop = logExtras.onAnswer(() => {
      if (isThere()) {
        done();
      }
    });
  });
}
