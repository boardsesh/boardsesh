// Which of the Logbook's filter surfaces is open: the inline rail under the
// capsule row, the filter sheet (and the section it opens on), and the setter
// picker route, whose picks come back through a handoff addressed to this
// Logbook alone.

import type { LogbookFilterState } from '@boardsesh/logbook';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createFilterPickerHandoffId } from '../../lib/filter-picker-handoff-id';
import { hapticSelection } from '../../lib/haptics';
import { subscribeToLogbookSetterSelection } from '../../lib/logbook-setter-handoff';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import type { LogbookRailKind } from './logbook-capsules';
import type { LogbookChangeSurface } from './use-logbook-filters';

// How long a setter push blocks another one if its picks never come back (a
// push that didn't land). Longer than the native push animation.
const SETTER_PUSH_RELEASE_MS = 1500;

export type UseLogbookFilterSurfacesOptions = {
  userId: string | undefined;
  filters: LogbookFilterState;
  /** Whether a capsule is pinned: a rail shows only while its capsule does. */
  isPinned: (kind: LogbookRailKind) => boolean;
  /** Tracks and commits a filter patch (`useLogbookFilters`). */
  changeFilters: (patch: Partial<LogbookFilterState>, surface: LogbookChangeSurface) => void;
};

export function useLogbookFilterSurfaces({
  userId,
  filters,
  isPinned,
  changeFilters,
}: UseLogbookFilterSurfacesOptions) {
  const scopedRouter = useScopedRouter();
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  // Which inline rail is open under the capsule row; one at a time. A rail only
  // shows while its capsule is pinned: the capsule is its one way out.
  const [openRail, setOpenRail] = useState<LogbookRailKind | null>(null);
  const visibleRail = openRail != null && isPinned(openRail) ? openRail : null;
  const handleToggleRail = useCallback((rail: LogbookRailKind) => {
    hapticSelection();
    setOpenRail((current) => (current === rail ? null : rail));
  }, []);

  // Which section the sheet opens scrolled to: the top, or When for "Custom…".
  const [sheetSection, setSheetSection] = useState<'when' | undefined>(undefined);
  const handleOpenFilters = useCallback(() => {
    hapticSelection();
    // Close any open inline rail so it doesn't linger under the sheet.
    setOpenRail(null);
    setSheetSection(undefined);
    setFilterSheetOpen(true);
  }, []);
  const handleOpenCustomDates = useCallback(() => {
    setOpenRail(null);
    setSheetSection('when');
    setFilterSheetOpen(true);
  }, []);

  const handleCloseFilters = useCallback(() => setFilterSheetOpen(false), []);

  // The setter picker is a route (native sheets can't stack). The capsule pushes
  // it directly; the sheet suspends itself first. The picks come back through
  // the handoff below, addressed to this Logbook alone.
  const [setterHandoffId] = useState(createFilterPickerHandoffId);
  // One picker at a time: set on push, cleared when its picks come back (every
  // removal hands them back) or, should the push never land, after a beat.
  const setterPushInFlightRef = useRef(false);
  const setterPushReleaseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releaseSetterPush = useCallback(() => {
    setterPushInFlightRef.current = false;
    if (setterPushReleaseRef.current) {
      clearTimeout(setterPushReleaseRef.current);
    }
    setterPushReleaseRef.current = null;
  }, []);
  useEffect(() => releaseSetterPush, [releaseSetterPush]);
  /**
   * Pushes the setter picker. `beforePush` runs only once the push is going
   * ahead (the sheet suspends there), so a refused push never hides the sheet.
   * Returns whether it pushed.
   */
  const handleOpenSetters = useCallback(
    (beforePush?: () => void): boolean => {
      if (!userId || setterPushInFlightRef.current) {
        return false;
      }
      setterPushInFlightRef.current = true;
      setterPushReleaseRef.current = setTimeout(releaseSetterPush, SETTER_PUSH_RELEASE_MS);
      beforePush?.();
      const current = filtersRef.current;
      scopedRouter.push({
        pathname: '/users/[userId]/logbook-setters',
        params: {
          userId,
          handoffId: setterHandoffId,
          setters: JSON.stringify(current.setterUsernames),
          boardType: current.boardType,
          layoutIds: JSON.stringify(current.layoutIds),
        },
      });
      return true;
    },
    [userId, scopedRouter, setterHandoffId, releaseSetterPush],
  );

  useEffect(
    () =>
      subscribeToLogbookSetterSelection(setterHandoffId, ({ setterUsernames, apply }) => {
        releaseSetterPush();
        const current = filtersRef.current.setterUsernames;
        const unchanged =
          current.length === setterUsernames.length &&
          current.every((setter, index) => setter === setterUsernames[index]);
        if (!unchanged) {
          changeFilters({ setterUsernames }, 'setter_picker');
        }
        // "Show climbs": back to the list. A suspended sheet closes rather than
        // coming back over it.
        if (apply) {
          setFilterSheetOpen(false);
        }
      }),
    [setterHandoffId, changeFilters, releaseSetterPush],
  );

  return {
    /** The open rail, or null; a rail whose capsule was unpinned reads as closed. */
    visibleRail,
    handleToggleRail,
    filterSheetOpen,
    /** The section the sheet opens on: undefined for the top, `when` for "Custom…". */
    sheetSection,
    handleOpenFilters,
    handleOpenCustomDates,
    handleCloseFilters,
    handleOpenSetters,
  };
}

export type LogbookFilterSurfaces = ReturnType<typeof useLogbookFilterSurfaces>;
