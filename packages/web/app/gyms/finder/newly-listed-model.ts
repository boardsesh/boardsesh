import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import {
  COPY_SEPARATOR,
  catalogueRank,
  hasPlaceableAddress,
  localityFromAddress,
  pinFamily,
  pinLetters,
} from '@boardsesh/gym-finder';
import type { FinderRowViewProps } from './finder-row';

/**
 * The server-rendered "Newly listed gyms" rows, from the directory query rather
 * than the map snapshot. That query knows each board's type but not where its
 * setup came from, so a row names the brands only ("Kilter · Tension"): no
 * layout, no size, no angle, and nothing it cannot stand behind.
 */

/**
 * A home-wall-like listing, by the snapshot encoder's rule: a climber listed
 * it, no address places it, and it has one board. Hidden from the gym lists
 * (verdict §4.1 rule 4); its own page and the server search still reach it.
 */
export function isHomeWallListing(gym: Pick<GymDirectoryCard, 'listingState' | 'address' | 'boardSummaries'>): boolean {
  return gym.listingState === 'CLIMBER_LISTED' && !hasPlaceableAddress(gym.address) && gym.boardSummaries.length === 1;
}

/** Distinct board types in catalogue order (Kilter, Tension, MoonBoard, then the rest). */
export function directoryBoardTypes(gym: Pick<GymDirectoryCard, 'boardSummaries'>): string[] {
  return [...new Set(gym.boardSummaries.map((summary) => summary.boardType))].sort(
    (left, right) => catalogueRank(left) - catalogueRank(right),
  );
}

export function newlyListedRow(gym: GymDirectoryCard, copy: { runByGym: string }): FinderRowViewProps {
  const boardTypes = directoryBoardTypes(gym);
  const footer = [localityFromAddress(gym.address), gym.listingState === 'RUN_BY_GYM' ? copy.runByGym : null]
    .filter((part): part is string => Boolean(part))
    .join(COPY_SEPARATOR);
  return {
    href: `/gym/${gym.slug}`,
    name: gym.name,
    letters: pinLetters(boardTypes),
    family: pinFamily(boardTypes),
    lines: boardTypes.length > 0 ? [boardTypes.map(formatBoardDisplayName).join(COPY_SEPARATOR)] : [],
    footer: footer || null,
  };
}
