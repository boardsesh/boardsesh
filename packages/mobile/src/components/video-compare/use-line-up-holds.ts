import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import type { VideoPlayer } from 'expo-video';
import { SIDES, type Side, type SideTimes } from '@boardsesh/video-compare';

/** What a finger can hold: one video's strip, or the scrubber that moves both. */
type Held = Side | 'both';
export type Holds = Record<Held, (isHeld: boolean) => void>;
/** Puts a strip on a moment, out of a drag or a coast. */
type StopAt = (at: number) => void;
export type Strips = Record<Side, (stopAt: StopAt) => () => void>;

/**
 * Which videos are being dragged. Those show many frames in a row, which a
 * player does more smoothly when it knows. It can't play until it is told otherwise.
 */
export function useLineUpHolds(
  players: Record<Side, VideoPlayer>,
  lining: RefObject<boolean>,
  /** Before a player is told that a finger is on it. */
  onGrab: () => void,
) {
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
        onGrab();
        held.current.add(what);
      } else {
        held.current.delete(what);
      }
      apply();
    };
    return { a: hold('a'), b: hold('b'), both: hold('both') };
  }, [apply, lining, onGrab]);
  const letGo = useCallback(() => {
    held.current.clear();
    apply();
  }, [apply]);
  const stops = useRef<Partial<Record<Side, StopAt>>>({});
  const onStrip = useMemo<Strips>(() => {
    const keep = (side: Side) => (stopAt: StopAt) => {
      stops.current[side] = stopAt;
      return () => {
        delete stops.current[side];
      };
    };
    return { a: keep('a'), b: keep('b') };
  }, []);
  /** At once, not with the next drawing: a strip that coasts can seek again before that. */
  const stopStrips = useCallback((at: SideTimes) => SIDES.forEach((side) => stops.current[side]?.(at[side])), []);
  return { isHeld, onHold, letGo, onStrip, stopStrips };
}
