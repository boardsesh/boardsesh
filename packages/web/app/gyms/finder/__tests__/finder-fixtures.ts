import type { FinderBoard, FinderGym, Translate } from '@boardsesh/gym-finder';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

/** The `gymFinder` catalog in en-US, as the finder's translator. */
export const translateEnUs: Translate = (key, params) => tFromCatalog('gymFinder', key, params);

/** A board the way the snapshot decoder builds one: unconfirmed setups carry no layout or size. */
export function finderBoard(boardType: string, confirmed = false): FinderBoard {
  return {
    boardType,
    src: confirmed ? 'o' : 'd',
    confirmed,
    layoutId: confirmed ? 1 : null,
    sizeId: confirmed ? 10 : null,
    angleState: null,
    fixedAngle: null,
  };
}

export function finderGym(slug: string, overrides: Partial<FinderGym> = {}): FinderGym {
  const boards = overrides.boards ?? [finderBoard('kilter')];
  return {
    slug,
    name: slug,
    lat: 51.5074,
    lng: -0.1278,
    countryCode: 'GB',
    locality: 'London',
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boardTypes: [...new Set(boards.map((board) => board.boardType))],
    origin: 'snapshot',
    ...overrides,
    boards,
  };
}
