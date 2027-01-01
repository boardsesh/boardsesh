// Keeps the app running in the background while the phone checks how the climber's videos end, with the system's
// card for it (`modules/background-work`), and says when it is done if they are not in the app by then. The
// iOS card is shared with posting (`background-work/share-work.ts`). Only for a check that a tap started: Try again,
// Check more videos, or a pick of videos to import. An import that goes on with its check by itself,
// after a restart or a pause, never asks for the card (`isByItself`), so leaving the app pauses that one.
// A check that stops, for heat, a Vision interruption or the climber's Stop, ends the card: nothing would move on it.

import { NOTICE_MS, settleWithin } from '../background-work/settle-within';
import { YOUR_VIDEOS_URL, type WorkHandle, type WorkWords } from '../background-work/share-work';
import type { ScanEnd, ScanNow } from './scan-run';

export type KeepScanIO = {
  work: Pick<WorkHandle, 'isAvailable' | 'begin' | 'update' | 'end' | 'onExpired'>;
  scan: {
    now: () => ScanNow | null;
    subscribe: (listener: () => void) => () => void;
    onEnded: (listener: (end: ScanEnd) => void) => () => void;
  };
  app: {
    /** On the screen, with nothing of the phone's own over it: the only place a request may come from. */
    isFront: () => boolean;
    /** In another app or locked. */
    isAway: () => boolean;
    subscribe: (listener: () => void) => () => void;
  };
  channel?: () => string;
  words: (now: ScanNow) => WorkWords;
  /**
   * Only once a check went through every video and could read one, with the app in the background. The card waits
   * for it, for at most `NOTICE_MS`, so iOS does not suspend the app before the phone has it.
   */
  notify: (end: ScanEnd) => void | Promise<void>;
  /** Milliseconds, and a repeating timer. The phone's own by default; tests drive them by hand. */
  clock?: { now: () => number; every: (ms: number, tick: () => void) => () => void };
};

/** How long one video takes before the run has timed one. A reading is a few seconds to half a minute. */
export const FIRST_VIDEO_MS = 20_000;
/** How far the card goes into one video by its estimate: never to the next whole video, which only a read reaches. */
const WITHIN_VIDEO_CAP = 0.9;
const TICK_MS = 1000;

/**
 * How far it is. `withinMs` is the time on the video being read now and `perVideoMs` what one took so far: the card
 * moves within a video too, but stays below the next whole one, so it never goes back when that video is done.
 */
export const scanFraction = ({ checked, total }: ScanNow, withinMs = 0, perVideoMs = FIRST_VIDEO_MS): number => {
  if (total <= 0) {
    return 0;
  }
  const within = checked < total && perVideoMs > 0 ? Math.min(WITHIN_VIDEO_CAP, withinMs / perVideoMs) : 0;
  return Math.min(1, Math.max(0, (checked + Math.max(0, within)) / total));
};

const phoneClock = {
  now: () => Date.now(),
  every: (ms: number, tick: () => void) => {
    const timer = setInterval(tick, ms);
    return () => clearInterval(timer);
  },
};

/** Starts following the check. Returns the way to stop, which also lets the app go. */
export function keepScanRunning(io: KeepScanIO): () => void {
  const { work, scan, app } = io;
  const clock = io.clock ?? phoneClock;
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let isStopped = false;
  /** After the system stopped it or said no: not again until the climber is back in the app. */
  let isHeldBack = false;
  let wasFront = app.isFront();
  let lastEnd: ScanEnd | null = null;
  let shown: string | null = null;
  /** The message about the run on its way to the phone. */
  let notice: Promise<void> | null = null;
  /** Requests made so far, so an end that waited never ends the card of a later check. */
  let starts = 0;
  /** When this check started and when its last video was done, for the estimate within a video. */
  let timing = { startedAt: 0, firstChecked: 0, checked: 0, videoStartedAt: 0 };
  let stopTicking: (() => void) | null = null;

  const fractionOf = (now: ScanNow) => {
    const at = clock.now();
    if (now.checked !== timing.checked) {
      timing = { ...timing, checked: now.checked, videoStartedAt: at };
    }
    const done = now.checked - timing.firstChecked;
    const perVideoMs = done > 0 ? (timing.videoStartedAt - timing.startedAt) / done : FIRST_VIDEO_MS;
    return scanFraction(now, at - timing.videoStartedAt, perVideoMs);
  };
  const cardOf = (now: ScanNow) => {
    const fraction = fractionOf(now);
    const words = io.words(now);
    return { card: { fraction, ...words }, key: `${Math.floor(fraction * 100)}|${words.title}|${words.subtitle}` };
  };
  const tick = (isOn: boolean) => {
    if (isOn && !stopTicking) {
      stopTicking = clock.every(TICK_MS, look);
    } else if (!isOn && stopTicking) {
      stopTicking();
      stopTicking = null;
    }
  };

  const start = (now: ScanNow) => {
    phase = 'starting';
    starts += 1;
    lastEnd = null;
    notice = null;
    const at = clock.now();
    timing = { startedAt: at, firstChecked: now.checked, checked: now.checked, videoStartedAt: at };
    const { card, key } = cardOf(now);
    shown = card.fraction > 0 ? null : key;
    void work
      .begin({ title: card.title, subtitle: card.subtitle, tapUrl: YOUR_VIDEOS_URL, channel: io.channel?.() })
      .then((isBegun) => {
        if (isStopped) {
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

  function look(): void {
    if (isStopped) {
      return;
    }
    const now = scan.now();
    const front = app.isFront();
    if (front && !wasFront) {
      isHeldBack = false;
    }
    wasFront = front;
    if (phase === 'starting') {
      return;
    }
    if (phase === 'running') {
      // A delayed grant can outlive the tapped check. An automatic retry must never inherit it.
      if (now === null || now.isByItself) {
        phase = 'idle';
        tick(false);
        finish(lastEnd?.finished ?? false);
        return;
      }
      tick(true);
      const { card, key } = cardOf(now);
      if (key !== shown) {
        shown = key;
        work.update(card);
      }
      return;
    }
    // Never from the background: the system takes a request only from an app in front, after the climber's tap.
    if (now !== null && !now.isByItself && front && !isHeldBack && work.isAvailable()) {
      start(now);
    }
  }

  /** Lets the card go, after the message about the run if one is on its way. */
  function finish(succeeded: boolean): void {
    const waitFor = notice;
    notice = null;
    if (!waitFor) {
      work.end(succeeded);
      return;
    }
    const startsBefore = starts;
    void waitFor.then(() => {
      if (starts === startsBefore) {
        work.end(succeeded);
      }
    });
  }

  const stops = [
    // Before `subscribe` hears that nothing runs, so the end waits for this.
    scan.onEnded((end) => {
      lastEnd = end;
      if (end.finished && end.checked > 0 && app.isAway() && work.isAvailable()) {
        notice = settleWithin(io.notify(end), NOTICE_MS);
      }
    }),
    scan.subscribe(look),
    app.subscribe(look),
    work.onExpired(() => {
      phase = 'idle';
      tick(false);
      isHeldBack = true;
    }),
  ];
  look();
  return () => {
    isStopped = true;
    stops.forEach((stop) => stop());
    tick(false);
    if (phase !== 'idle') {
      work.end(false);
    }
    phase = 'idle';
  };
}
