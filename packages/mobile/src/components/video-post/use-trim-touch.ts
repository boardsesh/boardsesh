import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TrimHandle } from '@boardsesh/video-edit';

export type TrimTouch = {
  /** Whose small steps show. Nobody's until a handle is touched. */
  touched: TrimHandle | null;
  /** Goes up with every touch, also on the same handle. */
  touches: number;
  /** The handle that is under a finger now. */
  held: TrimHandle | null;
  hold: (handle: TrimHandle) => void;
  touch: (handle: TrimHandle) => void;
  letGo: () => void;
};

/** Which end of the trim they are busy with. It is over when the video plays, and when they turn to the picture. */
export function useTrimTouch(isPlaying: boolean, opensOn: TrimHandle | null = null): TrimTouch {
  const [touched, setTouched] = useState(opensOn);
  const [touches, setTouches] = useState(0);
  const [held, setHeld] = useState<TrimHandle | null>(null);
  const touch = useCallback((handle: TrimHandle) => {
    setTouched(handle);
    setTouches((count) => count + 1);
    setHeld(null);
  }, []);
  const letGo = useCallback(() => setTouched(null), []);
  useEffect(() => {
    if (isPlaying) {
      setTouched(null);
    }
  }, [isPlaying]);
  return useMemo(
    () => ({ touched, touches, held, hold: setHeld, touch, letGo }),
    [touched, touches, held, touch, letGo],
  );
}
