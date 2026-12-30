import type { GymPickRow } from '@boardsesh/graphql/operations';
import { STORY_BOARDS } from './boards';
import { DISCOVER_STORY_COVER_CLIMBS } from './discover-covers';

const HOMEWALL = STORY_BOARDS['kilter-homewall-7x10'].board;

/** Three lists a gym picked for its Kilter Homewall. */
export const STORY_GYM_PICKS: readonly GymPickRow[] = (
  [
    { uuid: 'warm-up', name: 'Warm up here', cover: 'q5', climbCount: 12, low: 13, high: 16 },
    { uuid: 'first-visit', name: 'First visit', cover: 'q1', climbCount: 20, low: 16, high: 20 },
    { uuid: 'house-classics', name: 'House classics', cover: 'n5', climbCount: 31, low: 18, high: 24 },
  ] as const
).map(({ uuid, name, cover, climbCount, low, high }, position) => ({
  position,
  fitCount: null,
  angle: null,
  isVisibleToClimbers: true,
  shownToViewer: true,
  board: {
    ...HOMEWALL,
    boardType: HOMEWALL.boardName,
    uuid: 'story-homewall',
    name: 'Kilter Homewall',
  } as unknown as GymPickRow['board'],
  playlist: {
    uuid,
    name,
    boardType: 'kilter',
    layoutId: HOMEWALL.layoutId,
    climbCount,
    gradeSummary: { gradedClimbCount: climbCount, p10Difficulty: low, p90Difficulty: high },
    coverClimbs: [DISCOVER_STORY_COVER_CLIMBS[cover][0]],
  },
}));
