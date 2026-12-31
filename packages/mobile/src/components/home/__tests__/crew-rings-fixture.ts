import { row } from '../../../lib/climb-videos/__tests__/fixture';
import type { CrewVideoRing } from '../../../lib/video-post/climb-video-requests';
import type { LiveCardModel } from '../../live-sessions/live-session-model';

const personOf = (userId: string) => ({ userId, displayName: `${userId} Surname`, avatarUrl: null });

/** A session with these climbers in it, all of them followed unless it says who is. */
export const liveSession = (
  sessionId: string,
  userIds: readonly string[],
  changes: Partial<LiveCardModel> = {},
): LiveCardModel => ({
  sessionId,
  startedAtMs: 0,
  host: null,
  participants: userIds.map(personOf),
  participantCount: userIds.length,
  followedParticipantIds: [...userIds],
  viewerIsMember: false,
  boardUuid: null,
  boardName: 'Kilter Original',
  boardType: 'kilter',
  gymName: null,
  angle: 40,
  sendCount: 0,
  hardestSendGrade: null,
  currentClimbName: null,
  currentClimbGrade: null,
  reasons: ['FOLLOWING_USER'],
  ...changes,
});

/** The days in December on which this climber posted, newest first. Those of `watched` are not new any more. */
export const videoRing = (
  id: string,
  days: readonly number[],
  { watched = [], changes = {} }: { watched?: readonly number[]; changes?: Partial<CrewVideoRing> } = {},
): CrewVideoRing => {
  const climber = { id, displayName: `${id} Surname`, avatarUrl: null };
  const videos = days.map((day) =>
    row({ id: `${id}-${day}`, climber, postedAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z` }),
  );
  const unwatchedVideoIds = days.filter((day) => !watched.includes(day)).map((day) => `${id}-${day}`);
  return {
    climber,
    latestPostedAt: videos[0]?.postedAt ?? '',
    unwatchedCount: unwatchedVideoIds.length,
    unwatchedVideoIds,
    videos,
    ...changes,
  };
};
