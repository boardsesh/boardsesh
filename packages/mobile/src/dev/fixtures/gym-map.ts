import type { CardBoardInput, FinderBoard, FinderGym, GymCardDetail } from '@boardsesh/gym-finder';

/**
 * Gyms for the full-screen gym map stories (epic #8961). Names are made up,
 * except EustonWall, the place card the design mocks use. Positions are near
 * real climbing areas so clusters and the zoomed-out view look like the app.
 */

export const STORY_LONDON = { lat: 51.5074, lng: -0.1278 };

const kilterOriginal: FinderBoard = {
  boardType: 'kilter',
  src: 'k',
  confirmed: true,
  layoutId: 1,
  sizeId: 10,
  angleState: null,
  fixedAngle: null,
};
const tensionMirror: FinderBoard = {
  boardType: 'tension',
  src: 'a',
  confirmed: true,
  layoutId: 10,
  sizeId: 6,
  angleState: 'adjustable',
  fixedAngle: null,
};
const moonboard: FinderBoard = {
  boardType: 'moonboard',
  src: 'm',
  confirmed: false,
  layoutId: null,
  sizeId: null,
  angleState: null,
  fixedAngle: null,
};
const kilterUnconfirmed: FinderBoard = { ...kilterOriginal, src: 'd', confirmed: false, layoutId: null, sizeId: null };

function storyGym(
  slug: string,
  name: string,
  lat: number,
  lng: number,
  boards: FinderBoard[],
  extra: Partial<FinderGym> = {},
): FinderGym {
  return {
    slug,
    name,
    lat,
    lng,
    countryCode: 'GB',
    locality: 'London',
    runByGym: false,
    homeWall: false,
    approximate: false,
    hasWebsite: false,
    logoPath: null,
    boards,
    boardTypes: [...new Set(boards.map((board) => board.boardType))],
    origin: 'snapshot',
    ...extra,
  };
}

export const STORY_EUSTON_WALL = storyGym(
  'eustonwall',
  'EustonWall',
  51.5281,
  -0.1337,
  [kilterOriginal, tensionMirror],
  {
    locality: 'Camden, London',
    hasWebsite: true,
  },
);

const LONDON_GYMS: FinderGym[] = [
  STORY_EUSTON_WALL,
  storyGym('arch-street-boulders', 'Arch Street Boulders', 51.4989, -0.0902, [kilterOriginal, moonboard], {
    locality: 'Southwark, London',
    runByGym: true,
  }),
  storyGym('canal-side-climbing', 'Canal Side Climbing', 51.5362, -0.1033, [moonboard], {
    locality: 'Islington, London',
  }),
  storyGym('bermondsey-bouldering', 'Bermondsey Bouldering', 51.4951, -0.0672, [tensionMirror], {
    locality: 'Bermondsey, London',
  }),
  storyGym('hackney-wick-walls', 'Hackney Wick Walls', 51.5435, -0.0246, [kilterOriginal], {
    locality: 'Hackney, London',
  }),
  storyGym('vauxhall-board-room', 'Vauxhall Board Room', 51.4861, -0.1236, [kilterUnconfirmed], {
    locality: 'Vauxhall, London',
  }),
  storyGym('kings-cross-crimp', 'Kings Cross Crimp', 51.5347, -0.1246, [tensionMirror, moonboard], {
    locality: 'Kings Cross, London',
  }),
  storyGym('brixton-boulder-shed', 'Brixton Boulder Shed', 51.4613, -0.1156, [kilterOriginal], {
    locality: 'Brixton, London',
  }),
  storyGym('west-london-wall', 'West London Wall', 51.5079, -0.2241, [moonboard, kilterOriginal], {
    locality: 'Shepherd’s Bush, London',
  }),
  storyGym('greenwich-overhang', 'Greenwich Overhang', 51.4826, -0.0077, [tensionMirror], {
    locality: 'Greenwich, London',
  }),
  storyGym('stratford-steep', 'Stratford Steep', 51.5416, -0.0034, [kilterOriginal], { locality: 'Stratford, London' }),
  storyGym('clapham-crimps', 'Clapham Crimps', 51.4618, -0.1384, [moonboard], { locality: 'Clapham, London' }),
];

const UK_GYMS: FinderGym[] = [
  ['north-quarter-boulders', 'North Quarter Boulders', 53.4839, -2.2446, 'Manchester'],
  ['millstone-board-club', 'Millstone Board Club', 53.3811, -1.4701, 'Sheffield'],
  ['aire-valley-walls', 'Aire Valley Walls', 53.8008, -1.5491, 'Leeds'],
  ['harbourside-climbing', 'Harbourside Climbing', 51.4545, -2.5879, 'Bristol'],
  ['old-town-boulders', 'Old Town Boulders', 55.9533, -3.1883, 'Edinburgh'],
  ['clyde-board-room', 'Clyde Board Room', 55.8642, -4.2518, 'Glasgow'],
  ['jewellery-quarter-wall', 'Jewellery Quarter Wall', 52.4862, -1.8904, 'Birmingham'],
  ['bay-boulders', 'Bay Boulders', 51.4816, -3.1791, 'Cardiff'],
  ['tyne-climbing', 'Tyne Climbing', 54.9783, -1.6178, 'Newcastle'],
  ['lace-market-boulders', 'Lace Market Boulders', 52.9548, -1.1581, 'Nottingham'],
  ['peak-steep', 'Peak Steep', 53.2307, -1.7789, 'Buxton'],
  ['oxford-board-room', 'Oxford Board Room', 51.752, -1.2577, 'Oxford'],
].map(([slug, name, lat, lng, locality], index) =>
  storyGym(String(slug), String(name), Number(lat), Number(lng), index % 3 === 0 ? [moonboard] : [kilterOriginal], {
    locality: String(locality),
  }),
);

export const STORY_GYMS: readonly FinderGym[] = [...LONDON_GYMS, ...UK_GYMS];

/** What the gym read adds for EustonWall's card. */
export const STORY_EUSTON_DETAIL: GymCardDetail = {
  listingState: 'UNCLAIMED',
  website: 'https://example.com/eustonwall',
  canClaim: true,
};

/** EustonWall's fetched boards: both can be picked. */
export const STORY_EUSTON_BOARDS: readonly CardBoardInput[] = [
  {
    uuid: 'story-euston-kilter',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    angle: 40,
    isAngleAdjustable: true,
    setupSource: 'KILTER_IMPORT',
  },
  {
    uuid: 'story-euston-tension',
    boardType: 'tension',
    layoutId: 10,
    sizeId: 6,
    angle: 40,
    isAngleAdjustable: true,
    setupSource: 'AURORA_CRAWL',
  },
];
