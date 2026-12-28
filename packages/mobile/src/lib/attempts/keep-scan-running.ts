// Keeps the app running in the background while the iPhone checks how the climber's videos end, with the system's
// card for it (iOS 26, `modules/background-work`), and says when it is done if they are not in the app by then. The
// card is shared with posting (`background-work/share-work.ts`). Only for a check that a tap started: Find the sends,
// Suggest trims, Scan video or Try again. Nothing starts a check by itself, so a cold start never asks for the card.
// A check that stops, for heat, a Vision interruption or the climber's Stop, ends the card: nothing would move on it.

import type { WorkHandle, WorkWords } from '../background-work/share-work';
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
  words: (now: ScanNow) => WorkWords;
  /** Only once a check went through every video and could read one, with the app in the background. */
  notify: (end: ScanEnd) => void;
};

export const scanFraction = ({ checked, total }: ScanNow): number =>
  total > 0 ? Math.min(1, Math.max(0, checked / total)) : 0;

/** Starts following the check. Returns the way to stop, which also lets the app go. */
export function keepScanRunning(io: KeepScanIO): () => void {
  const { work, scan, app } = io;
  let phase: 'idle' | 'starting' | 'running' = 'idle';
  let isStopped = false;
  /** After the system stopped it or said no: not again until the climber is back in the app. */
  let isHeldBack = false;
  let wasFront = app.isFront();
  let lastEnd: ScanEnd | null = null;
  let shown: string | null = null;

  const cardOf = (now: ScanNow) => {
    const fraction = scanFraction(now);
    const words = io.words(now);
    return { card: { fraction, ...words }, key: `${Math.floor(fraction * 100)}|${words.title}|${words.subtitle}` };
  };

  const start = (now: ScanNow) => {
    phase = 'starting';
    lastEnd = null;
    const { card, key } = cardOf(now);
    shown = card.fraction > 0 ? null : key;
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
      if (now === null) {
        phase = 'idle';
        work.end(lastEnd?.finished ?? false);
        return;
      }
      const { card, key } = cardOf(now);
      if (key !== shown) {
        shown = key;
        work.update(card);
      }
      return;
    }
    // Never from the background: the system takes a request only from an app in front, after the climber's tap.
    if (now !== null && front && !isHeldBack && work.isAvailable()) {
      start(now);
    }
  }

  const stops = [
    scan.onEnded((end) => {
      lastEnd = end;
      if (end.finished && end.checked > 0 && app.isAway() && work.isAvailable()) {
        io.notify(end);
      }
    }),
    scan.subscribe(look),
    app.subscribe(look),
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
