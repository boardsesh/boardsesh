import { FIRST_VIDEO_MS, scanFraction } from '../../attempts/keep-scan-running';
import type { ScanNow } from '../../attempts/scan-run';

type Subscribe = (listener: () => void) => () => void;

export type FollowScanIO = {
  scan: { now: () => ScanNow | null; subscribe: Subscribe };
  card: { isOnCard: () => boolean; onCardChange: Subscribe };
};

const TICK_MS = 1000;

/**
 * How far the check of how videos end is, also within a video: reading a long one takes half a minute in which the row
 * says nothing new, and iOS may end a card that stands still. It is the estimate of `attempts/keep-scan-running.ts`:
 * the time on this video against what one took so far, and never as far as the next video. So a check that hangs does
 * come to a stop. The timer only runs while a check is on the card.
 */
export function followScan({ scan, card }: FollowScanIO) {
  /** When this check started or went on, and when its last video was done. */
  let timing: { startedAt: number; firstChecked: number; checked: number; videoStartedAt: number } | null = null;

  const look = (): void => {
    const now = scan.now();
    if (now === null) {
      timing = null;
      return;
    }
    const at = Date.now();
    const { checked } = now;
    if (timing === null) {
      timing = { startedAt: at, firstChecked: checked, checked, videoStartedAt: at };
    } else if (checked !== timing.checked) {
      timing = { ...timing, checked, videoStartedAt: at };
    }
  };

  const fraction = (): number => {
    look();
    const now = scan.now();
    if (now === null || timing === null) {
      return 0;
    }
    const { startedAt, firstChecked, checked, videoStartedAt } = timing;
    const done = checked - firstChecked;
    const perVideoMs = done > 0 ? (videoStartedAt - startedAt) / done : FIRST_VIDEO_MS;
    return scanFraction(now, Date.now() - videoStartedAt, perVideoMs);
  };

  /** Hears when a check starts or goes on. */
  const onStarted: Subscribe = (listener) => {
    let isOn = scan.now() !== null;
    return scan.subscribe(() => {
      const wasOn = isOn;
      isOn = scan.now() !== null;
      if (isOn && !wasOn) {
        listener();
      }
    });
  };

  /** Hears when `fraction` may have changed: every second on the card. */
  const subscribe: Subscribe = (listener) => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const stopTicking = () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const tick = () => {
      if (scan.now() !== null && card.isOnCard()) {
        timer ??= setInterval(listener, TICK_MS);
      } else {
        stopTicking();
      }
    };
    const leave = [
      scan.subscribe(() => {
        look();
        tick();
        listener();
      }),
      card.onCardChange(tick),
    ];
    tick();
    return () => {
      leave.forEach((stopHearing) => stopHearing());
      stopTicking();
    };
  };

  return { fraction, onStarted, subscribe };
}
