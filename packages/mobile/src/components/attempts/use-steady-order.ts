import { useLayoutEffect, useMemo, useRef } from 'react';
import type { ReadClip } from '../../lib/attempts/review-groups';

const idOf = ({ clip }: ReadClip) => clip.id;

/**
 * The videos in the order of the list. While one of them is open they stay in the order they had, and new ones come
 * after them. Otherwise the open one could move several pages when the logbook has been read or more videos land,
 * and a page that is no longer near the one on the screen loses its player.
 */
export function useSteadyOrder(inList: readonly ReadClip[], isOpen: boolean): readonly ReadClip[] {
  const before = useRef<readonly string[]>([]);
  const ordered = useMemo(() => {
    if (!isOpen) {
      return inList;
    }
    const places = new Map(before.current.map((id, place) => [id, place]));
    const placeOf = (reading: ReadClip) => places.get(idOf(reading)) ?? places.size;
    return [...inList].sort((one, other) => placeOf(one) - placeOf(other));
  }, [inList, isOpen]);
  useLayoutEffect(() => {
    before.current = ordered.map(idOf);
  }, [ordered]);
  return ordered;
}
