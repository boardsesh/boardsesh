// Fake data for the logbook arrival stories: a Kilter logbook of 238 sends
// since March 2019. Climbs reuse the bundled story board so the art draws
// offline. Never sent to a server.
import type { ArrivalClimb, LogbookArrival } from '@boardsesh/graphql/operations';
import { STORY_BOARD, STORY_CLIMBS } from './climbs';

export const ARRIVAL_STORY_NOW = Date.parse('2026-12-14T12:00:00.000Z');

const renderBoard = {
  layoutId: STORY_BOARD.layoutId,
  sizeId: STORY_BOARD.sizeId,
  setIds: STORY_BOARD.setIds.split(',').map(Number),
};

function storyClimb(index: number, name: string, difficulty: number, climbedAt: string): ArrivalClimb {
  const climb = STORY_CLIMBS[index] ?? STORY_CLIMBS[0];
  return {
    climbUuid: climb.uuid,
    name,
    angle: 40,
    isMirror: false,
    difficulty,
    frames: climb.frames,
    layoutId: STORY_BOARD.layoutId,
    renderBoard,
    climbedAt,
  };
}

/** Difficulty ids on the shared scale: 24 is 7b/V8, 20 is 6c/V5. */
export const ARRIVAL_STORY_HARDEST = storyClimb(0, 'Crimp Lord', 24, '2023-03-14T18:00:00.000Z');
export const ARRIVAL_STORY_GO_TO = storyClimb(4, 'Tuesday Ladder', 20, '2026-09-30T18:00:00.000Z');

export const ARRIVAL_STORY: LogbookArrival = {
  boardType: 'kilter',
  tickCount: 412,
  sendCount: 238,
  flashCount: 41,
  firstClimbedAt: '2019-03-12T18:00:00.000Z',
  hardestSend: ARRIVAL_STORY_HARDEST,
  goToClimb: ARRIVAL_STORY_GO_TO,
  goToSendCount: 23,
  // 238 sends over nine V grades, so the easiest two merge into one bar.
  gradeCounts: [
    { difficulty: 10, count: 6 },
    { difficulty: 14, count: 10 },
    { difficulty: 15, count: 15 },
    { difficulty: 16, count: 46 },
    { difficulty: 18, count: 30 },
    { difficulty: 19, count: 28 },
    { difficulty: 20, count: 26 },
    { difficulty: 21, count: 26 },
    { difficulty: 22, count: 27 },
    { difficulty: 23, count: 14 },
    { difficulty: 24, count: 10 },
  ],
  seenAt: null,
};

/** No climb sent three times: the last page shows the flashes. */
export const ARRIVAL_STORY_NO_GO_TO: LogbookArrival = { ...ARRIVAL_STORY, goToClimb: null, goToSendCount: null };
