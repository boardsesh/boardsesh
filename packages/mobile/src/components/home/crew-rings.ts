// Who has a ring on Home, and what it says. No React, no copy.

import { isHidden } from '../../lib/climb-videos/gone-videos';
import { shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import type { CrewVideoRing } from '../../lib/video-post/climb-video-requests';
import { isQuietSession, type LiveCardModel, type LiveCardPerson } from '../live-sessions/live-session-model';

type Person = Pick<LiveCardPerson, 'userId' | 'displayName' | 'avatarUrl'>;

type LiveRingItem = Person & { kind: 'live'; session: LiveCardModel };
/** `newCount` is 0 for somebody whose videos were all watched. Then `videos` is all of them, to watch again. */
type VideoRingItem = Person & {
  kind: 'video';
  newCount: number;
  videos: readonly ShownVideo[];
  latestPostedAt: string;
};
export type CrewRingItem = LiveRingItem | VideoRingItem;

export type CrewRingsInput = {
  viewerId: string | undefined;
  /** In the order that `useFollowedLiveSessions` keeps. */
  sessions: readonly LiveCardModel[];
  videoRings: readonly CrewVideoRing[];
  /** Videos and climbers that this phone has taken off its screens. */
  gone: ReadonlySet<string>;
  /** Per climber until when their videos were seen. Null while the server keeps the history itself. */
  marks: Readonly<Record<string, string>> | null;
};

/** The climbers they follow who are on a wall now, once each. Nobody is connected to a quiet session. */
function livePeople({ viewerId, sessions, gone }: CrewRingsInput): Map<string, CrewRingItem> {
  const people = new Map<string, CrewRingItem>();
  for (const session of sessions) {
    if (isQuietSession(session)) {
      continue;
    }
    const followed = new Set(session.followedParticipantIds);
    const roster = session.host ? [...session.participants, session.host] : session.participants;
    for (const { userId, displayName, avatarUrl } of roster) {
      if (followed.has(userId) && userId !== viewerId && !gone.has(userId) && !people.has(userId)) {
        people.set(userId, { kind: 'live', userId, displayName, avatarUrl, session });
      }
    }
  }
  return people;
}

function videoItem(ring: CrewVideoRing, { gone, marks }: CrewRingsInput): VideoRingItem | null {
  const { climber, latestPostedAt, unwatchedCount, unwatchedVideoIds } = ring;
  const videos = ring.videos.map(shownRow).filter((video) => !isHidden(gone, video));
  if (videos.length === 0) {
    return null;
  }
  const seenUntil = marks?.[climber.id];
  const isSeen = (id: string) => {
    const postedAt = ring.videos.find((row) => row.id === id)?.postedAt;
    return seenUntil !== undefined && postedAt !== undefined && Date.parse(postedAt) <= Date.parse(seenUntil);
  };
  const isUnwatched = new Set(unwatchedVideoIds);
  const unwatched = videos.filter(({ id }) => isUnwatched.has(id) && !isSeen(id));
  // The list has five at most and the count has all of them. A mark or a hidden video only comes off what is listed.
  const isWhole = unwatched.length === unwatchedVideoIds.length;
  const newCount = isWhole ? Math.max(unwatchedCount, unwatched.length) : unwatched.length;
  return {
    kind: 'video',
    userId: climber.id,
    displayName: climber.displayName,
    avatarUrl: climber.avatarUrl,
    newCount,
    videos: unwatched.length > 0 ? unwatched : videos,
    latestPostedAt,
  };
}

export type CrewRingCounts = { live_count: number; new_count: number; seen_count: number };

/** How many rings there are of each colour. */
export function countRings(rings: readonly CrewRingItem[]): CrewRingCounts {
  const live = rings.filter(({ kind }) => kind === 'live').length;
  const withNew = rings.filter((ring) => ring.kind === 'video' && ring.newCount > 0).length;
  return { live_count: live, new_count: withNew, seen_count: rings.length - live - withNew };
}

/**
 * Live first, in the order of their sessions. Then who has something new and then who hasn't, both by who posted
 * last. Somebody who is both is live.
 */
export function crewRings(input: CrewRingsInput): CrewRingItem[] {
  const live = livePeople(input);
  const withVideos = input.videoRings
    .filter(({ climber }) => !live.has(climber.id) && !input.gone.has(climber.id))
    .map((ring) => videoItem(ring, input))
    .filter((item) => item !== null)
    .sort(
      (one, other) =>
        Number(other.newCount > 0) - Number(one.newCount > 0) ||
        Date.parse(other.latestPostedAt) - Date.parse(one.latestPostedAt),
    );
  return [...live.values(), ...withVideos];
}
