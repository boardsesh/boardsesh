// Keeps the app running in the background while a climber's posts are made ready and go up, with the system's card
// or notification for it (iOS 26, Android 14, `modules/background-work`). It follows the one line that Your videos
// shows (`posting-now.ts`). It never stops or removes a post: Cancel in the card, or the system stopping the job, only
// means that the app is no longer kept running. Without the module, below iOS 26 or Android 14 and in a browser, it
// does nothing at all.

import {
  cardFraction,
  isStill,
  liveNotice,
  tallyTransfer,
  type PostedNotice,
  type Transfer,
  type Upload,
} from './background-card';
import { NOTICE_MS, settleWithin } from '../background-work/settle-within';
import { YOUR_VIDEOS_URL, type ExpiredReason, type WorkWords } from '../background-work/share-work';
import type { PostView } from './post-views';
import type { PostingNow } from './posting-now';

export type KeepRunningIO = {
  work: {
    isAvailable: () => boolean;
    /**
     * `channel` names the kind of notification on Android, `tapUrl` is where a tap on it leads and `transfer` what is
     * left to send. iOS takes none of them.
     */
    begin: (request: WorkWords & { channel: string; tapUrl: string; transfer: Transfer }) => Promise<boolean>;
    update: (card: { fraction: number; transfer: Transfer } & WorkWords) => void;
    end: (succeeded: boolean) => void;
    onExpired: (listener: (reason: ExpiredReason) => void) => () => void;
  };
  posting: {
    now: () => PostingNow | null;
    subscribe: (listener: () => void) => () => void;
    onDone: (listener: (up: readonly PostView[]) => void) => () => void;
  };
  /** The videos that need the app (`card-run.ts`): the card is only about those. */
  card: {
    now: () => PostingNow | null;
    subscribe: (listener: () => void) => () => void;
    /** The upload queue's own posts, for the bytes. */
    uploads: () => readonly Upload[];
  };
  cut: {
    done: () => number;
    subscribe: (listener: () => void) => () => void;
    /** A cut died with the app away and waits for the climber to be back (`cut-again.ts`). */
    waitsForApp: () => boolean;
    subscribeWaits: (listener: () => void) => () => void;
  };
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
  /** What Android's settings call this kind of notification: all work in progress, not only posts. */
  channel: () => string;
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
  let saying: Promise<void> | null = null;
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
  const tally = tallyTransfer();

  const isAway = () => app.isAway() && work.isAvailable();

  const isStillNow = (now: PostingNow | null) => isStill(now, io.cut.waitsForApp());

  const cardOf = (now: PostingNow) => {
    const fraction = cardFraction(now, io.cut.done());
    const words = io.words(now);
    const transfer = tally.look(io.card.uploads(), now.preparing > 0);
    const key = `${Math.floor(fraction * 100)}|${words.title}|${words.subtitle}|${transfer.total}|${transfer.sent}`;
    return { card: { fraction, ...words, transfer }, key };
  };
  const show = (now: PostingNow) => {
    const { card, key } = cardOf(now);
    if (key !== shown) {
      shown = key;
      work.update(card);
    }
  };

  const say = (notice: PostedNotice) => {
    saying = settleWithin(io.notify(notice), NOTICE_MS);
  };

  const letGo = (run: number) => {
    // Stopped meanwhile, by the climber, the system or the app, or another run has ended since.
    if (phase !== 'ending' || run !== ended) {
      return;
    }
    saying = null;
    const now = io.card.now();
    if (now !== null && !isStillNow(now)) {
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
    // soon as the task ends, so it ends once the phone has the message, or `NOTICE_MS` later without it.
    void Promise.resolve()
      .then(() => saying ?? undefined)
      .then(() => letGo(run));
  };

  const start = (now: PostingNow) => {
    phase = 'starting';
    saying = null;
    tally.reset();
    const { card, key } = cardOf(now);
    // The request has these words. How far it is follows once the system has it.
    shown = card.fraction > 0 ? null : key;
    failedAtBegin = now.failed;
    void work
      .begin({
        title: card.title,
        subtitle: card.subtitle,
        channel: io.channel(),
        tapUrl: YOUR_VIDEOS_URL,
        transfer: card.transfer,
      })
      .then((isBegun) => {
        if (isStopped) {
          if (isBegun) {
            work.end(false);
          }
          return;
        }
        if (!isBegun) {
          // Others may be on the card. This one asks again once the climber is back, and holds nothing until then.
          work.end(false);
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
    const now = io.card.now();
    const front = app.isFront();
    wasAway ||= app.isAway();
    if (front && wasAway) {
      wasAway = false;
      isHeldBack = false;
      isAsked = true;
    }
    followRun(posting.now());
    if (phase === 'starting' || phase === 'ending') {
      return;
    }
    if (phase === 'running') {
      // A cut that waits for the climber lets the app go too: a job with nothing to do only holds the notification.
      if (now === null || isStillNow(now)) {
        finish(now);
      } else {
        show(now);
      }
      return;
    }
    // Never from the background: the system takes a request only from an app in front, after the climber's tap.
    if (now !== null && !isStillNow(now) && front && isAsked && !isHeldBack && work.isAvailable()) {
      start(now);
    }
  }

  const stops = [
    posting.subscribe(look),
    io.card.subscribe(look),
    // After the line about the run: it says first whether something failed.
    posting.onDone((up) => {
      if (!endedWithFailure && up.length > 0 && isAway()) {
        say(liveNotice(up));
      }
    }),
    io.cut.subscribe(() => phase === 'running' && look()),
    // Also while idle: the cut that waited goes again once the climber is back, and so may the job.
    io.cut.subscribeWaits(look),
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
