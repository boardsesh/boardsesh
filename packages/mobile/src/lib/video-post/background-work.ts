// Keeps the app running in the background while a climber's posts are made ready and go up, with the system's card
// or notification for it (iOS 26, Android 14, `modules/background-work`). It follows the one line that Your videos
// shows (`posting-now.ts`). It never stops or removes a post: Cancel in the card, or the system stopping the job, only
// means that the app is no longer kept running. Without the module, below iOS 26 or Android 14 and in a browser, it
// does nothing at all.

import { cardFraction, isStill, liveNotice, type PostedNotice } from './background-card';
import type { PostView } from './post-views';
import type { PostingNow } from './posting-now';

export type WorkWords = { title: string; subtitle: string };

/** The longest the app is kept running for the message at the end of a run, should the phone never take it. */
const SAY_WITHIN_MS = 4_000;

/** Settles once the promise has, or after `ms` at the latest. */
const within = (promise: Promise<unknown>, ms: number) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });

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
  /**
   * Only while the app is not in front, and only on a phone that can keep it running. Settles once the phone has the
   * message: the app is kept running until then, for a few seconds at most.
   */
  notify: (notice: PostedNotice) => Promise<void> | void;
};

/** Starts following the posts. Returns the way to stop, which also lets the app go. */
export function keepPostsRunning(io: KeepRunningIO): () => void {
  const { work, posting, app } = io;
  /** `ending`: the run is over, and the app is kept running until the phone has the message about it. */
  let phase: 'idle' | 'starting' | 'running' | 'ending' = 'idle';
  /** The message about the run, while the phone takes it. */
  let saying: Promise<unknown> | null = null;
  /** How the run ended, for the system once the message is out. */
  let endsWith = false;
  /** Counts the runs that ended, so a wait for an older message ends no later task. */
  let ended = 0;
  let isStopped = false;
  /** After the system stopped it or said no: not again until the climber is back in the app. */
  let isHeldBack = false;
  /**
   * The climber did something since this started: a tap on Post, or coming back to the app. Not a cold start with
   * posts that go on by themselves: the system wants a request in answer to the climber.
   */
  let isAsked = false;
  /**
   * In another app or locked since the app was last in front. Kept while it is inactive on its way back: only then is
   * a return to the app the climber's doing, and not the close of Control Center or a sheet of the phone's own.
   */
  let wasAway = app.isAway();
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

  const say = (notice: PostedNotice) => {
    saying = Promise.resolve(io.notify(notice)).catch(() => undefined);
  };

  const letGo = (run: number) => {
    // Stopped meanwhile, by the climber, the system or the app, or another run has ended since.
    if (phase !== 'ending' || run !== ended) {
      return;
    }
    saying = null;
    const now = posting.now();
    if (now !== null && !isStill(now)) {
      // More to post came in meanwhile. The same task carries on: from the background no new one could begin.
      phase = 'running';
      show(now);
      return;
    }
    phase = 'idle';
    work.end(endsWith);
    look();
  };

  const finish = (now: PostingNow | null) => {
    phase = 'ending';
    ended += 1;
    const run = ended;
    // Nothing left: done, unless more failed meanwhile. Something left that waits for the climber: not done.
    endsWith = now === null || (now.onTheirWay === 0 && now.failed <= failedAtBegin);
    // The message about the run comes from the same change, right after this (`onDone`). iOS can suspend the app as
    // soon as the task ends, so it ends once the phone has the message, or a few seconds later without it.
    void Promise.resolve()
      .then(() => (saying ? within(saying, SAY_WITHIN_MS) : undefined))
      .then(() => letGo(run));
  };

  const start = (now: PostingNow) => {
    phase = 'starting';
    saying = null;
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
        say({ kind: 'failed' });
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
    wasAway ||= app.isAway();
    if (front && wasAway) {
      wasAway = false;
      isHeldBack = false;
      isAsked = true;
    }
    followRun(now);
    if (phase === 'starting' || phase === 'ending') {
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
        say(liveNotice(up));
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
    if (phase === 'running' || phase === 'ending') {
      work.end(phase === 'ending' && endsWith);
    }
    phase = 'idle';
  };
}
