'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { toggleLayoutFilter, toggleSizeFilter } from '@boardsesh/gym-filters';
import {
  activeFinderFilterCount,
  setFinderBoardTypes,
  toggleAngleState,
  type AngleStateFilter,
  type GymFinderFilter,
} from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { applyLocale } from '@/app/lib/i18n/locale-href';
import type { Locale } from '@/app/lib/i18n/config';
import { FINDER_CHIP_FACETS } from './finder-chips';
import { FACET_BASE_PATHS, type DirectoryFacet } from '../directory-facets';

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

/** The same values in any order: `[kilter, tension]` is `[tension, kilter]`, and unset is empty. */
function sameMembers<Value>(left: readonly Value[] | undefined, right: readonly Value[] | undefined): boolean {
  const leftSet = new Set(left ?? []);
  const rightSet = new Set(right ?? []);
  return leftSet.size === rightSet.size && [...leftSet].every((value) => rightSet.has(value));
}

/**
 * Two filters pick the same gyms: the same boards, setup facets and switches.
 * The server's `?q=` rows were filtered with the page's filter, so they stand
 * only while the live filter is still that one.
 */
export function sameFinderFilter(left: GymFinderFilter, right: GymFinderFilter): boolean {
  return (
    sameMembers(left.boardTypes, right.boardTypes) &&
    sameMembers(left.layoutIds, right.layoutIds) &&
    sameMembers(left.sizeIds, right.sizeIds) &&
    sameMembers(left.angleStates, right.angleStates) &&
    (left.multiBoardTypeOnly === true) === (right.multiBoardTypeOnly === true) &&
    (left.includeUnconfirmed === true) === (right.includeUnconfirmed === true) &&
    (left.showHomeWalls === true) === (right.showHomeWalls === true)
  );
}

/**
 * The facet page a filter is, if any: no filter is all gyms, and one of the
 * three chip boards on its own is that board's page. Several boards, another
 * type, or a board plus any other filter is no page: null.
 */
export function facetForFilter(filter: GymFinderFilter): DirectoryFacet | null {
  const boardTypes = filter.boardTypes ?? [];
  if (activeFinderFilterCount(filter) > boardTypes.length) {
    return null;
  }
  if (boardTypes.length === 0) {
    return 'all';
  }
  const [only] = boardTypes;
  return boardTypes.length === 1 ? (FINDER_CHIP_FACETS.find((facet) => facet === only) ?? null) : null;
}

/**
 * The facet page the address bar names. It starts as the page the server
 * rendered. When the climber's filter becomes a facet page, the URL becomes
 * that page's clean path (`history.replaceState`, the `#map=` hash kept, the
 * server's query params dropped), even when it is the facet the page already
 * was: `/gyms?boardType=kilter` with Kilter turned off is `/gyms`. A filter
 * back at the server's own is the server's URL and facet again; a filter that
 * is no facet page leaves the URL, and the h1 that goes with it, where they were.
 */
export function useFinderUrlFacet({
  facet,
  initial,
  filter,
  changed,
  locale,
}: {
  facet: DirectoryFacet;
  /** The filter the server rendered the page with. */
  initial: GymFinderFilter;
  filter: GymFinderFilter;
  changed: boolean;
  locale: Locale;
}): DirectoryFacet {
  const atServer = !changed || sameFinderFilter(filter, initial);
  const filterFacet = atServer ? facet : facetForFilter(filter);
  const [urlFacet, setUrlFacet] = useState(facet);
  if (filterFacet !== null && filterFacet !== urlFacet) {
    setUrlFacet(filterFacet);
  }
  // The address the server rendered, before any filter moved it.
  const serverHref = useRef<string | null>(null);
  useEffect(() => {
    serverHref.current ??= `${window.location.pathname}${window.location.search}`;
  }, []);
  useEffect(() => {
    if (!changed) {
      return;
    }
    const target = atServer ? serverHref.current : filterFacet && applyLocale(FACET_BASE_PATHS[filterFacet], locale);
    if (target && target !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', `${target}${window.location.hash}`);
    }
  }, [changed, atServer, filterFacet, locale]);
  return urlFacet;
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
