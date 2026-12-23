// The gym map's chip row (verdict §3): Filters with a count badge, a chip per
// pinned board type, and More for the types that aren't pinned. No counts on
// the chips: counts live in Filters. Pure, so the row and its tests read one rule.

import { FINDER_BOARD_TYPES, type GymFinderFilter } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import type { Capsule } from '../filter-capsules/CapsuleRow.types';

/** Filters in force, for the Filters badge: each board type, then one per other facet. */
export function activeFinderFilterCount(filter: GymFinderFilter): number {
  const facets = [filter.layoutIds, filter.sizeIds, filter.angleStates].filter((ids) => (ids?.length ?? 0) > 0);
  return (
    (filter.boardTypes?.length ?? 0) +
    facets.length +
    (filter.multiBoardTypeOnly ? 1 : 0) +
    (filter.showHomeWalls ? 1 : 0)
  );
}

export type GymFinderCapsuleInput = {
  filter: GymFinderFilter;
  /** Board types with a chip of their own, in the climber's order. */
  pinned: readonly BoardName[];
  /** The board rollout rule (`useIsBoardTypeVisible`): a type behind a launch flag that is off gets no chip. */
  isBoardTypeVisible: (boardType: BoardName) => boolean;
  labels: {
    /** "Filters", or "Filters · 2" with filters on: also its spoken label. */
    filters: string;
    more: string;
    boardName: (boardType: BoardName) => string;
  };
  onOpenFilters: () => void;
  onToggleBoardType: (boardType: BoardName) => void;
};

export function buildGymFinderCapsules({
  filter,
  pinned: pinnedTypes,
  isBoardTypeVisible,
  labels,
  onOpenFilters,
  onToggleBoardType,
}: GymFinderCapsuleInput): Capsule[] {
  const pinned = pinnedTypes.filter(isBoardTypeVisible);
  const selected = filter.boardTypes ?? [];
  const capsules: Capsule[] = [
    {
      kind: 'sheet',
      key: 'filters',
      label: labels.filters,
      accessibilityLabel: labels.filters,
      presentation: 'iconBadge',
      icon: 'filters',
      count: activeFinderFilterCount(filter),
      onPress: onOpenFilters,
    },
  ];
  for (const boardType of pinned) {
    capsules.push({
      kind: 'toggle',
      key: boardType,
      label: labels.boardName(boardType),
      active: selected.includes(boardType),
      onPress: () => onToggleBoardType(boardType),
    });
  }
  const unpinned = FINDER_BOARD_TYPES.filter(
    (boardType) => isBoardTypeVisible(boardType) && !pinned.includes(boardType),
  );
  if (unpinned.length > 0) {
    const pickedInMore = unpinned.filter((boardType) => selected.includes(boardType));
    capsules.push({
      kind: 'menu',
      key: 'more',
      // One type picked from More names it, as a menu chip names its value.
      label: pickedInMore.length === 1 ? labels.boardName(pickedInMore[0]) : labels.more,
      active: pickedInMore.length > 0,
      options: unpinned.map((boardType) => ({ value: boardType, label: labels.boardName(boardType) })),
      // Several types can be picked from More: each one picked shows its check.
      selected: undefined,
      selectedValues: pickedInMore,
      // Each option toggles its type, the checked one too.
      optionStyle: 'commands',
      onSelect: (value) => {
        const boardType = unpinned.find((option) => option === value);
        if (boardType) {
          onToggleBoardType(boardType);
        }
      },
    });
  }
  return capsules;
}
