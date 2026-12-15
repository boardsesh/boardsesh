import { isBetaVideoFilter, resolveBetaVideoFilter } from '@boardsesh/shared-schema';
import type { ClimbFilterState } from './filter-state';

export const MIN_ASCENTS_FILTER_OPTIONS = [0, 1, 10, 100, 1000, 10000] as const;

export function normalizeMinAscentsFilter(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

export function getMinAscentsFilterOptions(): number[] {
  return [...MIN_ASCENTS_FILTER_OPTIONS];
}

export function formatMinAscentsFilterCount(value: number): string {
  const normalizedValue = normalizeMinAscentsFilter(value);
  if (normalizedValue >= 1000 && normalizedValue % 1000 === 0) {
    return `${normalizedValue / 1000}k`;
  }
  return String(normalizedValue);
}

export function normalizeMinRatingFilter(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(5, Math.max(1, Math.ceil(value)));
}

export function getMinRatingPickerValue(value: number | null | undefined): number | null {
  const normalizedValue = normalizeMinRatingFilter(value);
  return normalizedValue === 0 ? null : normalizedValue;
}

export type GradeAccuracyBucket = 'off' | 'loose' | 'moderate' | 'tight';

/**
 * Maps the grade-accuracy wire value (`'0' | '0.05' | '0.1' | '0.2'`) to a
 * UX bucket name. Used by both the picker label lookup and the filter
 * summary text.
 */
export function gradeAccuracyBucket(value: string | null | undefined): GradeAccuracyBucket {
  if (value == null || value === '0') {
    return 'off';
  }
  if (value === '0.2') {
    return 'loose';
  }
  if (value === '0.1') {
    return 'moderate';
  }
  return 'tight';
}

/**
 * Filters an older app stored that no longer have a control, normalized on read
 * of a stored search or recent pill:
 *
 * - "established" is retired as a user-facing status (it's the same lever as
 *   `minAscents >= 2`, now folded into the Popularity control). Map it to `any`
 *   while preserving `minAscents`, so the UI never holds a status that has no
 *   control and the active-filter count doesn't double-count the one lever.
 *   The enum value is kept for back-compat.
 * - `holdIntegrity` was the spray-wall "Holds" filter (Current / All / Intact /
 *   Lost holds). It is gone: a climb that lost a hold is listed with a badge,
 *   and the app sends no integrity filter for a wall list. A stored value is
 *   dropped so it is not written back with the next save.
 *
 * Returns the same reference when there is nothing to change.
 */
export function normalizeRetiredFilters(state: ClimbFilterState): ClimbFilterState {
  const { holdIntegrity: retiredHoldIntegrity, ...withoutHoldIntegrity } = state as ClimbFilterState & {
    holdIntegrity?: unknown;
  };
  const statusRetired = state.status === 'established';
  const betaNeedsNormalization =
    state.onlyWithBetaVideos !== undefined ||
    (state.betaVideoFilter !== undefined &&
      (state.betaVideoFilter === 'any' || !isBetaVideoFilter(state.betaVideoFilter)));
  if (retiredHoldIntegrity === undefined && !statusRetired && !betaNeedsNormalization) {
    return state;
  }
  let base: ClimbFilterState = retiredHoldIntegrity === undefined ? state : withoutHoldIntegrity;
  if (betaNeedsNormalization) {
    const { onlyWithBetaVideos: _legacyBeta, betaVideoFilter: _betaMode, ...withoutBeta } = base;
    const betaMode = resolveBetaVideoFilter(state);
    base = betaMode === 'any' ? withoutBeta : { ...withoutBeta, betaVideoFilter: betaMode };
  }
  return statusRetired ? { ...base, status: 'any' } : base;
}
