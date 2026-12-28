// What a climber is posting right now, all of it together: for the row in Your videos, the dot on the tab and the
// message when it is done. A run starts with the first video on its way and ends with the last one.

import type { PostView, PostViews } from './post-views';

/** What the one line about all of them says. */
export type PostingLine = 'getting' | 'posting' | 'asks' | 'wifi' | 'signal' | 'failed';

export type PostingNow = {
  line: PostingLine;
  /** The one that goes up now, or that is made ready now. It counts the ones of this run that had that already. */
  number: number;
  total: number;
  /** Still on their way, whatever they wait for. */
  onTheirWay: number;
  failed: number;
  /** Not in the upload queue yet, so they need the app to stay open. */
  preparing: number;
  /** Wait for the climber: for an answer about mobile data, or for Wi-Fi. Nothing moves them without the climber. */
  waiting: number;
  /** Whole percents of the run, or null while there is nothing to count. */
  percent: number | null;
};

export const hasFailed = ({ status }: Pick<PostView, 'status'>): boolean =>
  // Deleted on another phone. Nothing went wrong with that one.
  status.kind === 'failed' && status.reason !== 'removed';
export const isOnItsWay = ({ status }: Pick<PostView, 'status'>): boolean =>
  status.kind !== 'live' && status.kind !== 'failed';

const MOVING: ReadonlySet<PostView['status']['kind']> = new Set(['uploading', 'almost-live']);
const WAITS_FOR_THEM: ReadonlySet<PostView['status']['kind']> = new Set(['mobile-data-question', 'waiting-for-wifi']);

function lineOf(working: readonly PostView[]): PostingLine {
  const isAny = (kind: PostView['status']['kind']) => working.some(({ status }) => status.kind === kind);
  if (working.length === 0) {
    return 'failed';
  }
  if (isAny('mobile-data-question')) {
    return 'asks';
  }
  // Whatever goes up meanwhile: this is the part that they have to stay for.
  if (isAny('preparing')) {
    return 'getting';
  }
  if (working.some(({ status }) => MOVING.has(status.kind))) {
    return 'posting';
  }
  if (isAny('waiting-for-wifi')) {
    return 'wifi';
  }
  return isAny('waiting-for-signal') ? 'signal' : 'posting';
}

/** Null while there is nothing on its way and nothing that failed. `up`: how many of this run are up already. */
export function postingNow(views: readonly PostView[], up: number): PostingNow | null {
  const working = views.filter(isOnItsWay);
  const failed = views.filter(hasFailed).length;
  if (working.length === 0 && failed === 0) {
    return null;
  }
  const total = up + working.length;
  const preparing = working.filter(({ status }) => status.kind === 'preparing').length;
  const waiting = working.filter(({ status }) => WAITS_FOR_THEM.has(status.kind)).length;
  const line = lineOf(working);
  const uploaded = working.reduce((sum, { percent }) => sum + percent, up * 100);
  return {
    line,
    number: line === 'getting' ? total - preparing + 1 : Math.min(up + 1, total),
    total,
    onTheirWay: working.length,
    failed,
    preparing,
    waiting,
    percent: uploaded === 0 || working.length === 0 ? null : Math.floor(uploaded / total),
  };
}

const isSame = (left: PostingNow | null, right: PostingNow | null) =>
  left === right ||
  (left !== null &&
    right !== null &&
    left.line === right.line &&
    left.number === right.number &&
    left.total === right.total &&
    left.onTheirWay === right.onTheirWay &&
    left.failed === right.failed &&
    left.preparing === right.preparing &&
    left.waiting === right.waiting &&
    left.percent === right.percent);

type Posts = { subscribe: (listener: () => void) => () => void; views: Pick<PostViews, 'all'> };

export type PostingRun = {
  /** The same object for as long as nothing in it changed. */
  now: () => PostingNow | null;
  subscribe: (listener: () => void) => () => void;
  /** Hears once per run, after the last one, about the videos that went up in it. */
  onDone: (listener: (up: readonly PostView[]) => void) => () => void;
};

export function createPostingRun({ subscribe, views }: Posts): PostingRun {
  const listeners = new Set<() => void>();
  const doneListeners = new Set<(up: readonly PostView[]) => void>();
  let onTheirWay: ReadonlySet<string> = new Set();
  let up: ReadonlySet<string> = new Set();
  let last: PostingNow | null = null;
  let read: readonly PostView[] | null = null;
  let stop: (() => void) | null = null;

  /** Takes in what changed. Resolves the run when nothing is left on its way. */
  const update = (): readonly PostView[] => {
    const all = views.all();
    if (all === read) {
      return [];
    }
    read = all;
    // One the server gave up on starts over under another id. It never went live, so it counts once.
    const wentLive = all.filter(({ id, status }) => status.kind === 'live' && onTheirWay.has(id));
    if (wentLive.length > 0) {
      up = new Set([...up, ...wentLive.map(({ id }) => id)]);
    }
    onTheirWay = new Set(all.filter(isOnItsWay).map(({ id }) => id));
    // After a sign-out they are all gone, and there is nothing to say about them.
    const done = onTheirWay.size === 0 ? all.filter(({ id }) => up.has(id)) : [];
    if (onTheirWay.size === 0) {
      up = new Set();
    }
    const next = postingNow(all, up.size);
    if (!isSame(last, next)) {
      last = next;
    }
    return done;
  };

  const heard = () => {
    const before = last;
    const done = update();
    if (last !== before) {
      listeners.forEach((listener) => listener());
    }
    if (done.length > 0) {
      doneListeners.forEach((listener) => listener(done));
    }
  };
  const isHeard = () => listeners.size > 0 || doneListeners.size > 0;
  const listen = <Listener>(to: Set<Listener>, listener: Listener) => {
    if (!isHeard()) {
      update();
      stop = subscribe(heard);
    }
    to.add(listener);
    return () => {
      to.delete(listener);
      if (!isHeard()) {
        stop?.();
        stop = null;
      }
    };
  };

  return {
    now() {
      if (!stop) {
        update();
      }
      return last;
    },
    subscribe: (listener) => listen(listeners, listener),
    onDone: (listener) => listen(doneListeners, listener),
  };
}
