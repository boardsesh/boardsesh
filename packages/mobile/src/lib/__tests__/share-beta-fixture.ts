import type { AscentFeedItem } from '@boardsesh/graphql/operations';

export function makeAscent(uuid: string, climbUuid = `climb-${uuid}`): AscentFeedItem {
  return {
    uuid,
    climbUuid,
    climbName: `Climb ${uuid}`,
    setterUsername: null,
    boardType: 'kilter',
    boardId: null,
    boardDisplayName: null,
    layoutId: 8,
    angle: 40,
    isMirror: false,
    status: 'send',
    attemptCount: 2,
    quality: null,
    difficulty: 20,
    difficultyName: 'V4',
    consensusDifficulty: 20,
    consensusDifficultyName: 'V4',
    boardseshDifficulty: null,
    boardseshConfidence: null,
    qualityAverage: null,
    isBenchmark: false,
    isNoMatch: false,
    comment: '',
    climbedAt: '2026-07-31T12:00:00.000Z',
    frames: 'p1r1',
  };
}
