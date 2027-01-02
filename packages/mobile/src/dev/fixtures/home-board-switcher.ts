import type { UserBoard } from '@boardsesh/shared-schema';
import { STORY_BOARDS } from './boards';

/** One of the climber's boards, with the art of a story board. */
function storyUserBoard(
  fixture: string,
  board: Pick<UserBoard, 'uuid' | 'name' | 'angle'> & Partial<UserBoard>,
): UserBoard {
  const { boardName, layoutId, sizeId, setIds } = STORY_BOARDS[fixture].board;
  return {
    slug: board.uuid,
    ownerId: null,
    boardType: boardName,
    layoutId,
    sizeId,
    setIds,
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    isOwned: true,
    isAngleAdjustable: true,
    createdAt: '2026-10-01T10:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: true,
    ...board,
  };
}

const SHARMA = { gymUuid: 'story-gym-sharma', gymName: 'Sharma Climbing Gavà' };
const FOIXARDA = { gymUuid: 'story-gym-foixarda', gymName: 'Climbat La Foixarda' };

export const STORY_SWITCHER_KILTER = storyUserBoard('kilter-original-12x12', {
  uuid: 'story-sharma-kilter',
  name: 'Kilter Board Original',
  angle: 40,
  ...SHARMA,
});
/** The boards at the gym of `STORY_SWITCHER_KILTER`. */
export const STORY_SWITCHER_GYM: UserBoard[] = [
  STORY_SWITCHER_KILTER,
  storyUserBoard('moonboard-2024', { uuid: 'story-sharma-moon', name: 'MoonBoard 2024', angle: 40, ...SHARMA }),
  storyUserBoard('tension-2-mirror', { uuid: 'story-sharma-tension', name: 'Tension Board 2', angle: 35, ...SHARMA }),
];
/** A gym with more boards than fit side by side: two with one name, and one with a name of three lines. */
export const STORY_SWITCHER_BIG_GYM: UserBoard[] = [
  ...STORY_SWITCHER_GYM,
  storyUserBoard('kilter-homewall-7x10', { uuid: 'story-sharma-small', name: 'Homewall', angle: 30, ...SHARMA }),
  storyUserBoard('kilter-homewall-10x10', { uuid: 'story-sharma-large', name: 'Homewall', angle: 30, ...SHARMA }),
  storyUserBoard('tension-original', {
    uuid: 'story-sharma-long',
    name: 'The steep Tension Board by the front desk, next to the café',
    angle: 50,
    ...SHARMA,
  }),
];
export const STORY_SWITCHER_GARAGE = storyUserBoard('tension-2-mirror', {
  uuid: 'story-garage',
  name: 'Garage Tension',
  angle: 35,
  locationName: 'Home',
});
/** The board at another gym than `STORY_SWITCHER_KILTER`, for a climber who just walked in there. */
export const STORY_ARRIVAL_KILTER = storyUserBoard('kilter-original-12x12', {
  uuid: 'story-foixarda-kilter',
  name: 'Kilter Board Original',
  angle: 45,
  ...FOIXARDA,
});
/** Two boxes of one make there that say no serial: it can be either. */
export const STORY_ARRIVAL_MOONS: UserBoard[] = [
  storyUserBoard('moonboard-2016', { uuid: 'story-foixarda-moon', name: 'MoonBoard 2016', angle: 40, ...FOIXARDA }),
  storyUserBoard('moonboard-2024', { uuid: 'story-foixarda-moon-2', name: 'MoonBoard 2024', angle: 25, ...FOIXARDA }),
];
export const STORY_ARRIVAL_GYM: UserBoard[] = [STORY_ARRIVAL_KILTER, ...STORY_ARRIVAL_MOONS];
export const STORY_SWITCHER_OWN: UserBoard[] = [STORY_ARRIVAL_KILTER, STORY_SWITCHER_GARAGE];
/** A whole first page of the climber's boards, the first with a gym of 54 characters. */
export const STORY_SWITCHER_MANY: UserBoard[] = [
  storyUserBoard('tension-original', {
    uuid: 'story-long',
    name: 'The Tension Board 2 Mirror by the front desk',
    angle: 40,
    gymUuid: 'story-gym-long',
    gymName: 'Southern Highlands Climbing and Bouldering Gym Bowral',
  }),
  ...STORY_SWITCHER_OWN,
  ...Array.from({ length: 17 }, (_, index) =>
    storyUserBoard(['moonboard-2016', 'kilter-homewall-7x10', 'grasshopper'][index % 3], {
      uuid: `story-many-${index}`,
      name: ['MoonBoard 2016', 'Kilter Homewall', 'Grasshopper'][index % 3],
      angle: 25 + (index % 4) * 5,
      gymUuid: `story-gym-${index}`,
      gymName: `Blochaus ${index + 1}`,
    }),
  ),
];
