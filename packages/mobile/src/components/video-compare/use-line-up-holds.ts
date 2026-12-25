import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side } from '@boardsesh/video-compare';

/** What a finger can hold: one video's strip, or the scrubber that moves both. */
type Held = Side | 'both';
export type Holds = Record<Held, (isHeld: boolean) => void>;

/**
 * Which videos are being dragged. Those show many frames in a row, which a
 * player does more smoothly when it knows. It can't play until it is told otherwise.
 */
export function useLineUpHolds(players: Record<Side, VideoPlayer>, lining: RefObject<boolean>) {
  const [isHeld, setHeld] = useState(false);
  const held = useRef(new Set<Held>());
  const scrubbing = useRef<Record<Side, boolean>>({ a: false, b: false });
  const apply = useCallback(() => {
    SIDES.forEach((side) => {
      const isMoving = held.current.has(side) || held.current.has('both');
      if (scrubbing.current[side] !== isMoving) {
        scrubbing.current[side] = isMoving;
        players[side].scrubbingModeOptions = { scrubbingModeEnabled: isMoving };
      }
    });
    setHeld(held.current.size > 0);
  }, [players]);
  const onHold = useMemo<Holds>(() => {
    const hold = (what: Held) => (isDown: boolean) => {
      // A drag can still be on its way when the step closes.
      if (isDown && lining.current) {
        held.current.add(what);
      } else {
        held.current.delete(what);
      }
      apply();
    };
    return { a: hold('a'), b: hold('b'), both: hold('both') };
  }, [apply, lining]);
  const letGo = useCallback(() => {
    held.current.clear();
    apply();
  }, [apply]);
  return { isHeld, onHold, letGo };
}
