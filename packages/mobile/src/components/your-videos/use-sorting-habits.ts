import { useCallback, useMemo, useRef, useState } from 'react';
import { FIRST_SLOW } from '../video-player/slow-speed';

/**
 * What they picked on one video and want on the next: the sound, off until they turn it on, and the slow speed.
 * The review has it and not the player, which is gone each time that they pick a climb.
 */
export function useSortingHabits() {
  const [isOn, setOn] = useState(false);
  const toggle = useCallback(() => setOn((was) => !was), []);
  const lastSlow = useRef(FIRST_SLOW);
  return useMemo(() => ({ sound: { isOn, onToggle: toggle }, lastSlow }), [isOn, toggle]);
}

export type SortingHabits = ReturnType<typeof useSortingHabits>;
