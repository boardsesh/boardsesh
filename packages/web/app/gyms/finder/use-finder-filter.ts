'use client';

import { useMemo, useState } from 'react';
import { toggleLayoutFilter, toggleSizeFilter } from '@boardsesh/gym-filters';
import {
  setFinderBoardTypes,
  toggleAngleState,
  type AngleStateFilter,
  type GymFinderFilter,
} from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { FINDER_CHIP_FACETS } from './finder-chips';
import type { DirectoryFacet } from '../directory-facets';

export type FinderFilterActions = {
  toggleBoardType: (boardType: BoardName) => void;
  toggleLayout: (layoutId: number) => void;
  toggleSize: (sizeIds: number[]) => void;
  toggleAngle: (angleState: AngleStateFilter) => void;
  setIncludeUnconfirmed: (on: boolean) => void;
  setMultiBoardType: (on: boolean) => void;
  setShowHomeWalls: (on: boolean) => void;
  reset: () => void;
};

const NO_FILTER: GymFinderFilter = {};

/**
 * The facet whose heading and lead describe a filter: one of the three chip
 * boards on its own, else all gyms. The h1 follows the filter, so deselecting
 * Kilter on `/gyms/kilter` never leaves "Kilter board gyms" over every gym.
 */
export function facetForFilter(filter: GymFinderFilter): DirectoryFacet {
  const [only, ...others] = filter.boardTypes ?? [];
  const chipFacet = FINDER_CHIP_FACETS.find((facet) => facet === only);
  return chipFacet && others.length === 0 ? chipFacet : 'all';
}

/**
 * The map's filter, as the app keeps it (5b): chips, More and the Filters view
 * all write it, and every change applies at once to rows, pins and counts.
 * It starts from the URL (`/gyms/kilter`, `?boardType=`, `?layout=`), so the
 * first render matches the server's; after that it lives in the page only.
 */
export function useFinderFilter(initial: GymFinderFilter) {
  const [filter, setFilter] = useState<GymFinderFilter>(initial);
  const [changed, setChanged] = useState(false);
  const actions = useMemo<FinderFilterActions>(() => {
    const update = (next: (current: GymFinderFilter) => GymFinderFilter) => {
      setChanged(true);
      setFilter(next);
    };
    return {
      toggleBoardType: (boardType) =>
        update((current) => {
          const picked = current.boardTypes ?? [];
          const next = picked.includes(boardType)
            ? picked.filter((type) => type !== boardType)
            : [...picked, boardType];
          return setFinderBoardTypes(current, next);
        }),
      toggleLayout: (layoutId) => update((current) => toggleLayoutFilter(current, layoutId)),
      toggleSize: (sizeIds) => update((current) => toggleSizeFilter(current, sizeIds)),
      toggleAngle: (angleState) => update((current) => toggleAngleState(current, angleState)),
      setIncludeUnconfirmed: (on) => update((current) => ({ ...current, includeUnconfirmed: on || undefined })),
      setMultiBoardType: (on) => update((current) => ({ ...current, multiBoardTypeOnly: on || undefined })),
      setShowHomeWalls: (on) => update((current) => ({ ...current, showHomeWalls: on || undefined })),
      reset: () => update(() => NO_FILTER),
    };
  }, []);
  return { filter, actions, changed };
}
