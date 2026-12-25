// How long the first swipe in the player of beta videos takes (mobile, docs/operations/hosted-beta.md). The
// server never hears about that: it hands out the links, and the wait is on the phone.
//
// Kept out of SHARED_EVENTS: www plays no videos posted here. Nothing here may name a video, a climb or a
// climber, or say how much of anything they watched.

export const VIDEO_PLAYER_EVENTS = {
  // Their first swipe to a next video. Once at most each time the player is open.
  SwipeTimed: 'Video Swipe Timed',
} as const;

export type VideoPlayerEventName = (typeof VIDEO_PLAYER_EVENTS)[keyof typeof VIDEO_PLAYER_EVENTS];

/** `left`: they were gone before it played. `failed`: it did not play at all. */
export type VideoSwipeOutcome = 'played' | 'left' | 'failed';

export type VideoSwipeTimedProps = {
  outcome: VideoSwipeOutcome;
  /** From the page that turned to a picture that moves, or to what happened before that. */
  wait_ms: number;
  /** It was ready to play before the swipe. */
  preloaded: boolean;
  /** On mobile data, or another connection that the phone says costs money. */
  metered: boolean;
};

export function videoSwipeTimed(swipe: {
  outcome: VideoSwipeOutcome;
  waitMs: number;
  preloaded: boolean;
  metered: boolean;
}): { name: typeof VIDEO_PLAYER_EVENTS.SwipeTimed; properties: VideoSwipeTimedProps } {
  return {
    name: VIDEO_PLAYER_EVENTS.SwipeTimed,
    properties: {
      outcome: swipe.outcome,
      wait_ms: Math.round(swipe.waitMs),
      preloaded: swipe.preloaded,
      metered: swipe.metered,
    },
  };
}
