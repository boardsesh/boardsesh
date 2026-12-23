import { useMemo, useState } from 'react';
import { toggleLayoutFilter, toggleSizeFilter } from '@boardsesh/gym-filters';
import {
  setFinderBoardTypes,
  toggleAngleState,
  type AngleStateFilter,
  type GymFinderFilter,
} from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';

export type GymFinderFilterActions = {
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
 * The gym map's filter, kept for the visit: chips and the Filters sheet both
 * write it, and every change applies at once. The board types the screen
 * opened with ("Search gyms" from a Kilter row, the picker card's chips) start
 * picked.
 */
export function useGymFinderFilter(initialBoardTypes: readonly BoardName[] = []) {
  const [filter, setFilter] = useState<GymFinderFilter>(() =>
    initialBoardTypes.length > 0 ? { boardTypes: [...initialBoardTypes] } : NO_FILTER,
  );
  const actions = useMemo<GymFinderFilterActions>(
    () => ({
      toggleBoardType: (boardType) =>
        setFilter((current) => {
          const picked = current.boardTypes ?? [];
          const next = picked.includes(boardType)
            ? picked.filter((type) => type !== boardType)
            : [...picked, boardType];
          return setFinderBoardTypes(current, next);
        }),
      toggleLayout: (layoutId) => setFilter((current) => toggleLayoutFilter(current, layoutId)),
      toggleSize: (sizeIds) => setFilter((current) => toggleSizeFilter(current, sizeIds)),
      toggleAngle: (angleState) => setFilter((current) => toggleAngleState(current, angleState)),
      setIncludeUnconfirmed: (on) => setFilter((current) => ({ ...current, includeUnconfirmed: on || undefined })),
      setMultiBoardType: (on) => setFilter((current) => ({ ...current, multiBoardTypeOnly: on || undefined })),
      setShowHomeWalls: (on) => setFilter((current) => ({ ...current, showHomeWalls: on || undefined })),
      reset: () => setFilter(NO_FILTER),
    }),
    [],
  );
  return { filter, actions };
}
