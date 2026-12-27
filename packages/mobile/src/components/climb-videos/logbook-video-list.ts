import { isWaiting } from '../../lib/climb-videos/log-batches';
import { logExtras } from '../../lib/climb-videos/log-extras';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { logExtrasRefusal } from '../../lib/climb-videos/server-refuses';
import { onceEach, ownVideoStore, type OwnPage, type OwnVideoList } from '../video-player/own-videos';
import { repeatsOf } from '../attempts/log-project';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { ownRowVideosNow } from './log-videos-now';
import { ownPages, pagesAfter } from './own-pages';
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
  /** Opens Your videos for this row. Null while the library isn't open. */
  seeAttempts: (entry: Entry) => (() => void) | null;
};

/**
 * The climber's own videos in the order of their logbook, from the row they tapped. A row without a video is not in
 * it. Only rows after the last known one are added, so nothing moves under the finger. A row that the server has not
 * answered on holds back itself and the rows after it, unless the phone has private attempts on it: those play at once,
 * and a posted video that turns up on it later goes at the end. So does one on a row above the tapped one.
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

  /** Rows that are in the list while the server may still name a posted video on them. */
  let late: readonly Entry[] = [...rows.slice(0, Math.max(0, at)), tapped].filter((entry) => !isSettled(entry));
  /** Those it had its time for. The last page doesn't wait for them, and one that comes after all is still added. */
  const givenUp = new Set<string>();
  let pages: readonly OwnPage[] = [...before, ...opened];
  let waiting: readonly Entry[] = at === -1 ? [] : rows.slice(at + 1);
  let hasMore = at !== -1 && hadMore;
  let isLoading = false;
  const taken = new Set(rows.slice(0, at + 1).flatMap(logsOf));

  const hasOnlyPrivate = (entry: Entry) => {
    const found = pagesOf(entry);
    return found.length > 0 && found.every((page) => page.kind === 'attempt' && page.attempt.postId === null);
  };
  /**
   * The logs that the next page added to a row that is here already: with Combine repeats, the logs of one row can be
   * split over two pages. As a row of their own, so the logs that are here don't wait for the server again.
   */
  const addedTo = (entry: Entry | undefined): Entry[] => {
    const added = (entry && repeatsOf(entry))?.filter(({ uuid }) => !taken.has(uuid)) ?? [];
    return entry && added.length > 0 ? [{ ...entry, uuid: added[0].uuid, groupItems: added }] : [];
  };
  /** Takes the rows up to the first that has to wait for the server. */
  const take = (isEnough = false) => {
    const until = isEnough ? -1 : waiting.findIndex((entry) => !isSettled(entry) && !hasOnlyPrivate(entry));
    const ready = until === -1 ? waiting : waiting.slice(0, until);
    waiting = waiting.slice(ready.length);
    for (const entry of ready) {
      logsOf(entry).forEach((uuid) => taken.add(uuid));
    }
    late = [...late, ...ready.filter((entry) => !isSettled(entry))];
    pages = [...pages, ...onceEach(ready.flatMap(pagesOf), pages)];
  };
  /** All that the answers so far allow. */
  const grow = () => {
    const answered = late.filter(isSettled);
    if (answered.length > 0) {
      late = late.filter((entry) => !answered.includes(entry));
      const posted = answered.flatMap(pagesOf).filter(({ kind }) => kind === 'posted');
      pages = [...pages, ...pagesAfter(pages, posted)];
    }
    take();
  };
  grow();
  const { now, subscribe: listen, become } = ownVideoStore({ pages, rest: 'all', canLoad: false });
  const isUnsure = () => late.some(({ uuid }) => !givenUp.has(uuid));
  const isLeft = () => hasMore || waiting.length > 0 || isUnsure();
  const tell = (rest: ReturnType<typeof now>['rest']) =>
    become({ pages, rest, canLoad: rest === 'coming' && !isLoading });

  const takeAll = async () => {
    // With more logs to come, a late video of these is no reason to wait.
    const isDone = () => waiting.length === 0 && (hasMore || !isUnsure());
    grow();
    if (isDone()) {
      return;
    }
    // What is there already doesn't wait for the rest.
    tell('coming');
    await answersFor(() => {
      grow();
      tell('coming');
      return isDone();
    });
    take(true);
    late.forEach(({ uuid }) => givenUp.add(uuid));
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
        waiting = last === -1 ? [] : [...addedTo(next.rows[last]), ...next.rows.slice(last + 1)];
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
  /** Between two pages of logs, and after the last one. */
  const hear = () => {
    const [hadPages, hadLeft] = [pages.length, isLeft()];
    grow();
    if (isLoading || (pages.length === hadPages && isLeft() === hadLeft)) {
      return;
    }
    const { rest } = now();
    const isStopped = rest === 'failed' || (rest === 'paused' && pages.length === hadPages);
    const onward = isStopped ? rest : 'coming';
    tell(isLeft() ? onward : 'all');
  };
  let listeners = 0;
  let stopHearing = () => {};
  const subscribe = (listener: () => void) => {
    const stop = listen(listener);
    listeners += 1;
    if (listeners === 1) {
      stopHearing = logExtras.onAnswer(hear);
      hear();
    }
    return () => {
      stop();
      listeners -= 1;
      if (listeners === 0) {
        stopHearing();
      }
    };
  };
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
