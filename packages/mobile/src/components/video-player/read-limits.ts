import type { VideoPlayer } from 'expo-video';

/** How far a player of a stream reads ahead of where it is, and how large a picture it takes. */
export type ReadLimits = {
  /** Null leaves it to the phone. */
  seconds: number | null;
  /** Only counts when the player is made. */
  isSmall: boolean;
};

// The server cuts a video in pieces of 4 seconds. At 720p a piece is about 1.2 MB and at 1080p about 1.9 MB,
// and about 2.3 MB and 4.6 MB when the video has 60 pictures a second and a lot of movement. One hard move
// after a still wall can make a piece a little larger than that.

/** Two pieces. The video in front has this much in hand before the next one gets any. */
export const ROOM_SECONDS = 8;
/** What the next video reads before the swipe: enough to start at once, and to be filled up while it plays. */
const NEXT_SECONDS = 8;
/** One piece, which is all it costs when they never swipe. */
const NEXT_SECONDS_METERED = 4;
/** The phone alone reads up to a minute ahead, and many videos are left after a few seconds. */
const FRONT_SECONDS_METERED = 12;
/** Reads nothing more: every player has this much by the time it can play. */
const HELD_BACK_SECONDS = 1;

/** The same objects each time, so a page only draws again when its own limits change. */
const LIMITS = {
  front: { seconds: null, isSmall: false },
  frontMetered: { seconds: FRONT_SECONDS_METERED, isSmall: true },
  waiting: { seconds: NEXT_SECONDS, isSmall: false },
  waitingMetered: { seconds: NEXT_SECONDS_METERED, isSmall: true },
  heldBack: { seconds: HELD_BACK_SECONDS, isSmall: false },
  heldBackMetered: { seconds: HELD_BACK_SECONDS, isSmall: true },
} satisfies Record<string, ReadLimits>;

type Reader = { isActive: boolean; isStalled: boolean; isMetered: boolean };
export function limitsFor({ isActive, isStalled, isMetered }: Reader): ReadLimits {
  if (isActive) {
    return isMetered ? LIMITS.frontMetered : LIMITS.front;
  }
  if (isStalled) {
    return isMetered ? LIMITS.heldBackMetered : LIMITS.heldBack;
  }
  return isMetered ? LIMITS.waitingMetered : LIMITS.waiting;
}

/** 720p, upright or on its side. A square, because the limit is a box that the picture has to fit in. */
const SMALL = { width: 1280, height: 1280 };

/**
 * When a player is made, and not after that: with another limit Android throws away what it has read. So a video
 * that was loaded on mobile data stays at 720p, also after it comes in front.
 */
export function limitSize(player: VideoPlayer, { isSmall }: ReadLimits) {
  if (isSmall) {
    player.maxResolution = SMALL;
  }
}

export function limitReading(player: VideoPlayer, { seconds }: ReadLimits) {
  player.bufferOptions = seconds === null ? {} : { preferredForwardBufferDuration: seconds };
}
