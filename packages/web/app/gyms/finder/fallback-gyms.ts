import { isBoardTypeVisible, type BoardVisibilityFlags } from '@boardsesh/board-config/visibility';
import type { GymDirectoryCard } from '@boardsesh/graphql/operations';
import {
  HOME_WALL_COORDINATE_DECIMALS,
  isFinderBoardType,
  listingHasRoundedPin,
  roundCoordinate,
  type DecodedGymSnapshot,
  type FinderGym,
} from '@boardsesh/gym-finder';
import { directoryFinderGym } from './newly-listed-model';

/**
 * One `searchGyms` row as a map gym, for when the snapshot can't be had (a
 * backend from before it, an unreadable version, a failed download). The read
 * says nothing about setup sources, so every board reads "setup not confirmed".
 *
 * The snapshot encoder's pin rule holds here too (`listingHasRoundedPin`): a
 * person's listing no address places, or one whose listing state is missing
 * or unknown, sits on a 2 dp pin (about 1 km) and reads as approximate, so the
 * fallback never draws a home more precisely than the snapshot would; the
 * home-wall label is the directory rows' (`isHomeWallListing`). Spray walls
 * and board types this visitor may not see are dropped, as on the server
 * render. Null without a slug or a pin.
 */
export function fallbackFinderGym(card: GymDirectoryCard, visibilityFlags: BoardVisibilityFlags): FinderGym | null {
  const { slug, latitude, longitude } = card;
  if (!slug || typeof latitude !== 'number' || typeof longitude !== 'number') {
    return null;
  }
  const visible = {
    ...card,
    boardSummaries: card.boardSummaries.filter(
      (summary) => isFinderBoardType(summary.boardType) && isBoardTypeVisible(summary.boardType, visibilityFlags),
    ),
  };
  const gym = directoryFinderGym(visible);
  if (!listingHasRoundedPin(card.listingState, card.address)) {
    return gym;
  }
  return {
    ...gym,
    lat: roundCoordinate(latitude, HOME_WALL_COORDINATE_DECIMALS),
    lng: roundCoordinate(longitude, HOME_WALL_COORDINATE_DECIMALS),
    approximate: true,
  };
}

/** The fallback read as the snapshot shape the finder reads: west to east, indexed by slug. */
export function fallbackSnapshot(
  cards: readonly GymDirectoryCard[],
  visibilityFlags: BoardVisibilityFlags,
): DecodedGymSnapshot {
  const gyms = cards
    .map((card) => fallbackFinderGym(card, visibilityFlags))
    .filter((gym): gym is FinderGym => gym !== null)
    .sort((left, right) => left.lng - right.lng || left.slug.localeCompare(right.slug));
  return {
    // No build time: the fallback is a live read, never "gyms as of".
    generatedAt: '',
    gyms,
    bySlug: new Map(gyms.map((gym) => [gym.slug, gym])),
    dropped: { rows: cards.length - gyms.length, boards: 0 },
  };
}
