import type { PostEngineIO } from './post-engine-io';

/** Waits with the engine's own timer, and no longer than until the signal is aborted. */
export const sleepWith =
  ({ setTimer, clearTimer }: Pick<PostEngineIO, 'setTimer' | 'clearTimer'>) =>
  (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        clearTimer(alarm);
        signal.removeEventListener('abort', wake);
        resolve();
      };
      const alarm = setTimer(wake, ms);
      signal.addEventListener('abort', wake);
    });
