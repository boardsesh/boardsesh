// Whether this phone is cutting a video for a post right now. That stops when the phone locks, so it is kept awake for
// it. Not for one that waits for a signal, for Wi-Fi, for an answer or for its turn.

const listeners = new Set<() => void>();
const progressListeners = new Set<() => void>();
let atWork = 0;
/** How far the cut is that runs now, from 0 to 1. One at a time: the jobs never run two. */
let done = 0;
/** Cuts that died with the app away and wait for the climber to be back before the next go (`cut-again.ts`). */
let waitingForApp = 0;

const tell = () => listeners.forEach((listener) => listener());

const count = (change: number) => {
  atWork += change;
  done = 0;
  tell();
};

export const isCutting = () => atWork > 0;

/**
 * A cut died with the app away and waits for the climber. Nothing is made ready meanwhile, so the system is not asked
 * to keep the app running for it (`background-card.ts`).
 */
export const cutWaitsForApp = () => waitingForApp > 0;

/** Said around the wait for the climber. `subscribeCutting` hears it. */
export const waitsForApp = (isWaiting: boolean) => {
  waitingForApp = Math.max(0, waitingForApp + (isWaiting ? 1 : -1));
  tell();
};

/** For the system's card. 0 while nothing is cut. */
export const cutDone = () => (atWork > 0 ? done : 0);

const listen = (to: Set<() => void>, listener: () => void) => {
  to.add(listener);
  return () => {
    to.delete(listener);
  };
};

export const subscribeCutting = (listener: () => void): (() => void) => listen(listeners, listener);

/** Hears how far the cut is, about four times a second. Not for a component. */
export const subscribeCutDone = (listener: () => void): (() => void) => listen(progressListeners, listener);

/** `cut` gets the way to say how far it is. */
export async function whileCutting<Cut>(cut: (onProgress: (fraction: number) => void) => Promise<Cut>): Promise<Cut> {
  count(1);
  try {
    return await cut((fraction) => {
      if (Number.isFinite(fraction)) {
        done = Math.min(Math.max(fraction, 0), 1);
        progressListeners.forEach((listener) => listener());
      }
    });
  } finally {
    count(-1);
  }
}
