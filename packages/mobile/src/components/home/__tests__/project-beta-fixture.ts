import type { ClimbProject } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../../db/queries/get-activity-ticks-local';
import { row } from '../../../lib/climb-videos/__tests__/fixture';
import type { ClimbVideo, ClimbVideoCount } from '../../../lib/video-post/climb-video-requests';

export const project = (climbUuid: string, lastTried = '2026-12-10T18:00:00.000Z'): ClimbProject<ActivityTick> => ({
  latest: {
    climbUuid,
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    status: 'attempt',
    attemptCount: 2,
    climbedAt: lastTried,
    difficulty: 22,
    climbName: `Name of ${climbUuid}`,
  },
  tries: 12,
  sessions: 3,
  lastTriedMs: Date.parse(lastTried),
});

export const video = (id: string, postedAt: string, changes: Partial<ClimbVideo> = {}): ClimbVideo =>
  row({
    id,
    postedAt,
    layoutId: 1,
    climber: { id: `climber-${id}`, displayName: `Climber ${id}`, avatarUrl: null },
    ...changes,
  });

/** Nothing of it was watched unless `changes` says so. */
export const answer = (
  climbUuid: string,
  videos: readonly ClimbVideo[],
  changes: Partial<ClimbVideoCount> = {},
): ClimbVideoCount => ({
  boardName: 'kilter',
  climbUuid,
  count: videos.length,
  unwatchedCount: videos.length,
  newSinceCount: videos.length,
  videos,
  ...changes,
});
