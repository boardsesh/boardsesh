import { vi } from 'vitest';
import type { TFunction } from 'i18next';
import { DEFAULT_CLIMB_FILTER_STATE } from '@boardsesh/climb-filters';
import { DEFAULT_PINNED_CHIPS } from '../../../lib/pinnable-chips';
import type { Capsule } from '../../filter-capsules/CapsuleRow.types';
import type { FilterChipRowProps } from '../FilterChipRow.types';

// Returns the key, with the interpolated count where there is one, so each
// assertion names the exact catalog key in play.
export const mockT = ((key: string, options?: { count?: number }) =>
  options?.count == null ? key : `${key}(${options.count})`) as unknown as TFunction<'climbs'>;

export function makeProps(overrides: Partial<FilterChipRowProps> = {}): FilterChipRowProps {
  return {
    pinnedChips: DEFAULT_PINNED_CHIPS,
    activeFilterCount: 0,
    onOpenFilters: vi.fn(),
    recentFilters: [],
    currentFilters: DEFAULT_CLIMB_FILTER_STATE,
    currentSearchText: '',
    onApplyRecent: vi.fn(),
    onClearRecent: vi.fn(),
    gradeLabel: 'Grade',
    gradeActive: false,
    onOpenGrade: vi.fn(),
    gradeRailOpen: false,
    onCloseGrade: vi.fn(),
    dimensionChips: [],
    minAscents: undefined,
    onChangePopularity: vi.fn(),
    minRating: undefined,
    onChangeRating: vi.fn(),
    progress: 'all',
    onChangeProgress: vi.fn(),
    canFilterProgress: true,
    collection: 'any',
    onChangeCollection: vi.fn(),
    canFilterPersonalCollections: true,
    isSprayWall: false,
    sortBy: DEFAULT_CLIMB_FILTER_STATE.sortBy,
    sortActive: false,
    onChangeSort: vi.fn(),
    accuracyValue: 'off',
    onChangeAccuracy: vi.fn(),
    climbType: 'boulders',
    onChangeClimbType: vi.fn(),
    betaVideoFilter: 'any',
    onChangeBetaVideoFilter: vi.fn(),
    benchmarksActive: false,
    onToggleBenchmarks: vi.fn(),
    ...overrides,
  };
}

export function capsuleByKey<K extends Capsule['kind']>(
  capsules: Capsule[],
  key: string,
  kind: K,
): Extract<Capsule, { kind: K }> {
  const capsule = capsules.find((candidate) => candidate.key === key);
  if (!capsule || capsule.kind !== kind) {
    throw new Error(`missing ${kind} capsule ${key}`);
  }
  return capsule as Extract<Capsule, { kind: K }>;
}
