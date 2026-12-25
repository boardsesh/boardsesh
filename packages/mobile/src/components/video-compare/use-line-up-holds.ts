import { useCallback, useMemo, useState } from 'react';
import type { Side } from '@boardsesh/video-compare';

/** What a finger can hold: one video's strip, or the scrubber that moves both. */
type Held = Side | 'both';
export type Holds = Record<Held, (isHeld: boolean) => void>;

const NOTHING: ReadonlySet<Held> = new Set();

/** Whether anything is being dragged. Two thumbs can hold a strip each, and lift one at a time. */
export function useLineUpHolds() {
  const [held, setHeld] = useState(NOTHING);
  const onHold = useMemo<Holds>(() => {
    const hold = (what: Held) => (isDown: boolean) =>
      setHeld((before) => {
        const others = [...before].filter((other) => other !== what);
        return new Set(isDown ? [...others, what] : others);
      });
    return { a: hold('a'), b: hold('b'), both: hold('both') };
  }, []);
  const letGo = useCallback(() => setHeld(NOTHING), []);
  return { isHeld: held.size > 0, onHold, letGo };
}
