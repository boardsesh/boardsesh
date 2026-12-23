import { FINDER_BOARD_TYPES } from '@boardsesh/gym-finder';
import type { BoardName } from '@boardsesh/shared-schema';
import { createPinnedChipsStore } from '../pinned-chips-store';

/** The preference-store key for the gym finder's pins. Never shared with another surface. */
export const GYM_FINDER_PINNED_CHIPS_STORAGE_KEY = 'pinnedGymFinderChips';

/** The three brands most gyms have (verdict §3); every other type waits in More until pinned. */
export const GYM_FINDER_DEFAULT_PINNED_CHIPS: readonly BoardName[] = (
  ['kilter', 'tension', 'moonboard'] as const
).filter((boardType) => FINDER_BOARD_TYPES.includes(boardType));

/**
 * Which board types get a chip of their own on the gym map (the rest sit in
 * More). Device-global, like the Logbook's pins. The catalog is the finder's
 * board types, so spray walls can never be pinned, and a type a later app adds
 * drops out of an older one's row without a migration. Unpinning every type
 * sticks across restarts: Filters and More still list them all.
 */
export const gymFinderPinnedChipsStore = createPinnedChipsStore<BoardName>({
  storageKey: GYM_FINDER_PINNED_CHIPS_STORAGE_KEY,
  catalog: FINDER_BOARD_TYPES,
  defaults: GYM_FINDER_DEFAULT_PINNED_CHIPS,
  keepEmpty: true,
});

export const useGymFinderPinnedChips = gymFinderPinnedChipsStore.usePinnedChips;
