import type { UserBoard } from '@boardsesh/shared-schema';
import { STORY_BOARDS } from './boards';

/** A board of the story gym, with the art of a story board. */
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

/** The gym every board here is at. */
export const STORY_COVERS_GYM_UUID = 'story-gym-sharma';
const SHARMA = { gymUuid: STORY_COVERS_GYM_UUID, gymName: 'Sharma Climbing Gavà' };

/** A tall wall, a wide one and the 10x12 home wall: a cover shows each of them whole. */
export const STORY_COVERS_SHAPES: UserBoard[] = [
  storyUserBoard('kilter-homewall-10x12', {
    uuid: 'story-shape-homewall',
    name: 'Homewall 10x12',
    angle: 40,
    ...SHARMA,
  }),
  storyUserBoard('moonboard-2016', { uuid: 'story-shape-moon', name: 'MoonBoard 2016', angle: 40, ...SHARMA }),
  storyUserBoard('kilter-homewall-7x10', { uuid: 'story-shape-small', name: 'Homewall 7x10', angle: 30, ...SHARMA }),
];
export const STORY_COVERS_THREE: UserBoard[] = [
  storyUserBoard('kilter-original-12x12', {
    uuid: 'story-sharma-kilter',
    name: 'Kilter Board Original',
    angle: 40,
    ...SHARMA,
  }),
  storyUserBoard('moonboard-2024', { uuid: 'story-sharma-moon', name: 'MoonBoard 2024', angle: 40, ...SHARMA }),
  storyUserBoard('tension-2-mirror', { uuid: 'story-sharma-tension', name: 'Tension Board 2', angle: 35, ...SHARMA }),
];
/** One of the gym's boards is a Spraywall whose holds are not checked yet. */
export const STORY_COVERS_UNFINISHED: UserBoard[] = [
  STORY_COVERS_THREE[0],
  storyUserBoard('kilter-homewall-7x10', {
    uuid: 'story-sharma-spray',
    name: 'Training room',
    angle: 40,
    ...SHARMA,
    boardType: 'spray',
    sprayImport: {
      wallUuid: 'story-sharma-spray',
      versionId: 'story-sharma-spray-v1',
      stage: 'ready',
    } as UserBoard['sprayImport'],
  }),
  STORY_COVERS_THREE[1],
];
/** A gym with more boards than fit side by side: two with one name, and one with a name of three lines. */
export const STORY_COVERS_BIG_GYM: UserBoard[] = [
  ...STORY_COVERS_THREE,
  storyUserBoard('kilter-homewall-7x10', { uuid: 'story-sharma-small', name: 'Homewall', angle: 30, ...SHARMA }),
  storyUserBoard('kilter-homewall-10x10', { uuid: 'story-sharma-large', name: 'Homewall', angle: 30, ...SHARMA }),
  storyUserBoard('tension-original', {
    uuid: 'story-sharma-long',
    name: 'The steep Tension Board by the front desk, next to the café',
    angle: 50,
    ...SHARMA,
  }),
];
