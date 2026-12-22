import type { FinderBoard, FinderGym } from '../finder-gym';
import type { BoardSetupSourceCode } from '../snapshot-types';

export const LONDON = { lat: 51.5074, lng: -0.1278 };

/** A finder board as `decodeGymSnapshot` would build it for `src`. */
export function board(
  boardType: string,
  src: BoardSetupSourceCode | null,
  { layoutId = 1, sizeId = 10, angleState = null, fixedAngle = null }: Partial<FinderBoard> = {},
): FinderBoard {
  const confirmed = src === 'k' || src === 'a' || src === 'o';
  return {
    boardType,
    src,
    confirmed,
    layoutId: confirmed ? layoutId : null,
    sizeId: confirmed ? sizeId : null,
    angleState: src === 'a' ? angleState : null,
    fixedAngle: src === 'a' && angleState === 'fixed' ? fixedAngle : null,
  };
}

export function gym(slug: string, overrides: Partial<FinderGym> = {}): FinderGym {
  const boards = overrides.boards ?? [board('kilter', 'k')];
  return {
    slug,
    name: slug,
    lat: LONDON.lat,
    lng: LONDON.lng,
    countryCode: 'GB',
    locality: null,
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boardTypes: [...new Set(boards.map((entry) => entry.boardType))],
    origin: 'snapshot',
    ...overrides,
    boards,
  };
}
