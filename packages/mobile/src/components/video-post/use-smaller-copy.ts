import { useCallback, useEffect, useRef, useState } from 'react';
import { makeSmallerCopyHere } from '../../lib/video-post/phone-copy';
import type { ClipToSend, PickedClip } from '../../lib/video-post/smaller-copy';

export type MakingCopy = {
  percent: number;
  /** It is made to crop the video, whatever its size. */
  isCropping: boolean;
  /** Not any more once it is finished and on its way to the queue. */
  canStop: boolean;
};

/** Makes the copy that goes up, smaller or cropped, and says how far it is. None outlives the screen. */
export function useSmallerCopy(generation: number) {
  const [making, setMaking] = useState<MakingCopy | null>(null);
  const running = useRef<AbortController | null>(null);
  /**
   * The next copy waits until this one has settled. On Android a stopped copy is gone by then. On iOS it can
   * still be ending while the next one starts. That does no harm: each has its own file and deletes only that.
   */
  const last = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => () => running.current?.abort(), []);

  /** Null when it was stopped. */
  const make = useCallback(
    async (clip: PickedClip): Promise<ClipToSend | null> => {
      const run = new AbortController();
      const { signal } = run;
      running.current = run;
      const isCropping = !!clip.frame;
      const onProgress = (done: number) => {
        const percent = Math.floor(done * 100);
        if (!signal.aborted) {
          setMaking((shown) => (shown?.percent === percent ? shown : { percent, isCropping, canStop: true }));
        }
      };
      onProgress(0);
      const copying = last.current.then(() => makeSmallerCopyHere(clip, generation, { signal, onProgress }));
      last.current = copying.catch(() => {});
      const copy = await copying;
      if (copy && !signal.aborted) {
        running.current = null;
        setMaking({ percent: 100, isCropping, canStop: false });
      }
      return copy;
    },
    [generation],
  );
  const clear = useCallback(() => {
    running.current = null;
    setMaking(null);
  }, []);
  /** False when there is nothing left to stop. */
  const stop = useCallback((): boolean => {
    if (!running.current) {
      return false;
    }
    running.current.abort();
    clear();
    return true;
  }, [clear]);
  return { making, make, clear, stop };
}
