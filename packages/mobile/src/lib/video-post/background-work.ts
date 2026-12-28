// Keeps the app running in the background while a climber's posts are made ready and go up, with the system's card
// or notification for it (iOS 26, Android 14, `modules/background-work`). It follows the one line that Your videos
// shows (`posting-now.ts`). It never stops or removes a post: Cancel in the card, or the system stopping the job, only
// means that the app is no longer kept running. Without the module, below iOS 26 or Android 14 and in a browser, it
// does nothing at all.

import { cardFraction, isStill, liveNotice, type PostedNotice } from './background-card';
import type { PostView } from './post-views';
import type { PostingNow } from './posting-now';

export type WorkWords = { title: string; subtitle: string };

export type KeepRunningIO = {
  work: {
    isAvailable: () => boolean;
    begin: (words: WorkWords) => Promise<boolean>;
    update: (card: { fraction: number } & WorkWords) => void;
    end: (succeeded: boolean) => void;
    onExpired: (listener: () => void) => () => void;
  };
  posting: {
    now: () => PostingNow | null;
    subscribe: (listener: () => void) => () => void;
    onDone: (listener: (up: readonly PostView[]) => void) => () => void;
  };
  cut: { done: () => number; subscribe: (listener: () => void) => () => void };
  /** The climber did something with their posts (`climber-asked.ts`). */
  asked: (listener: () => void) => () => void;
  app: {
    /** On the screen, with nothing of the phone's own over it: the only place a request may come from. */
    isFront: () => boolean;
    /** In another app or locked. Not under the phone's own sheet or Control Center: the toast says it there. */
    isAway: () => boolean;
    subscribe: (listener: () => void) => () => void;
  };
  words: (posting: PostingNow) => WorkWords;
  /** Only while the app is not in front, and only on a phone that can keep it running. */
  notify: (notice: PostedNotice) => void;
};

/** Starts following the posts. Returns the way to stop, which also lets the app go. */
export function keepPostsRunning(io: KeepRunningIO): () => void {
  const { work, posting, app } = io;
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let isStopped = false;
  /** After the system stopped it or said no: not again until the climber is back in the app. */
  let isHeldBack = false;
  /**
   * The climber did something since this started: a tap on Post, or coming back to the app. Not a cold start with
   * posts that go on by themselves: the system wants a request in answer to the climber.
   */
  let isAsked = false;
  let wasFront = app.isFront();
  /** What the card says now, so it hears only what changed: whole percents and other words. */
  let shown: string | null = null;
  let failedAtBegin = 0;
  /** For the message at the end of a run. */
  let wasOnTheirWay = (posting.now()?.onTheirWay ?? 0) > 0;
  let failedBeforeRun = posting.now()?.failed ?? 0;
  let endedWithFailure = false;

  const isAway = () => app.isAway() && work.isAvailable();

  const cardOf = (now: PostingNow) => {
    const fraction = cardFraction(now, io.cut.done());
    const words = io.words(now);
    return { card: { fraction, ...words }, key: `${Math.floor(fraction * 100)}|${words.title}|${words.subtitle}` };
  };
  const show = (now: PostingNow) => {
    const { card, key } = cardOf(now);
    if (key !== shown) {
      shown = key;
      work.update(card);
    }
  };

  const finish = (now: PostingNow | null) => {
    phase = 'idle';
    // Nothing left: done, unless more failed meanwhile. Something left that waits for the climber: not done.
    work.end(now === null || (now.onTheirWay === 0 && now.failed <= failedAtBegin));
  };

  const start = (now: PostingNow) => {
    phase = 'starting';
    const { card, key } = cardOf(now);
    // The request has these words. How far it is follows once the system has it.
    shown = card.fraction > 0 ? null : key;
    failedAtBegin = now.failed;
    void work.begin({ title: card.title, subtitle: card.subtitle }).then((isBegun) => {
      if (isStopped) {
        if (isBegun) {
          work.end(false);
        }
        return;
      }
      phase = isBegun ? 'running' : 'idle';
      isHeldBack = !isBegun;
      look();
    });
  };

  const followRun = (now: PostingNow | null) => {
    const isOnTheirWay = (now?.onTheirWay ?? 0) > 0;
    if (isOnTheirWay && !wasOnTheirWay) {
      failedBeforeRun = now?.failed ?? 0;
      endedWithFailure = false;
    } else if (!isOnTheirWay && wasOnTheirWay) {
      endedWithFailure = (now?.failed ?? 0) > failedBeforeRun;
      if (endedWithFailure && isAway()) {
        io.notify({ kind: 'failed' });
      }
    }
    wasOnTheirWay = isOnTheirWay;
  };

  function look(): void {
    if (isStopped) {
      return;
    }
    const now = posting.now();
    const front = app.isFront();
    if (front && !wasFront) {
      isHeldBack = false;
      isAsked = true;
    }
    wasFront = front;
    followRun(now);
    if (phase === 'starting') {
      return;
    }
    if (phase === 'running') {
      if (now === null || isStill(now)) {
        finish(now);
      } else {
        show(now);
      }
      return;
    }
    // Never from the background: the system takes a request only from an app in front, after the climber's tap.
    if (now !== null && !isStill(now) && front && isAsked && !isHeldBack && work.isAvailable()) {
      start(now);
    }
  }

  const stops = [
    posting.subscribe(look),
    // After the line about the run: it says first whether something failed.
    posting.onDone((up) => {
      if (!endedWithFailure && up.length > 0 && isAway()) {
        io.notify(liveNotice(up));
      }
    }),
    io.cut.subscribe(() => phase === 'running' && look()),
    app.subscribe(look),
    io.asked(() => {
      isAsked = true;
      look();
    }),
    work.onExpired(() => {
      phase = 'idle';
      isHeldBack = true;
    }),
  ];
  look();
  return () => {
    isStopped = true;
    stops.forEach((stop) => stop());
    if (phase === 'running') {
      work.end(false);
    }
    phase = 'idle';
  };
}
