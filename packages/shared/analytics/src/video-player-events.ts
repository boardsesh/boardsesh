// Where climbers open beta videos from, and how long the first swipe in the player takes (mobile,
// docs/operations/hosted-beta.md). The server never hears about either.
//
// Kept out of SHARED_EVENTS: www plays no videos posted here. Nothing here may name a video, a climb or a
// climber, or say how much of anything they watched.

export const VIDEO_PLAYER_EVENTS = {
  // Their first swipe to a next video. Once at most each time the player is open.
  SwipeTimed: 'Video Swipe Timed',
  // They opened the player on a video posted here, from one of our own screens. Not for coming back to one
  // from its climb, for an admin at work, or for a private attempt.
  Opened: 'Beta Video Opened',
} as const;

export type VideoPlayerEventName = (typeof VIDEO_PLAYER_EVENTS)[keyof typeof VIDEO_PLAYER_EVENTS];

/** Where the video was tapped. `logbook`: a log, their own or somebody else's. `climb`: the climb's own page.
 * `session`: a session's own page. `notice`: a notification, or the message that their own is up. */
export type VideoOpenedSource =
  | 'home_project_beta'
  | 'home_fresh_beta'
  | 'feed_card'
  | 'crew_ring'
  | 'climb'
  | 'session'
  | 'logbook'
  | 'profile'
  | 'your_videos'
  | 'notice'
  | 'other';

export type BetaVideoOpenedProps = { source: VideoOpenedSource; board_name: string; is_own: boolean };

export function betaVideoOpened(opened: { source: VideoOpenedSource; boardName: string; isOwn: boolean }): {
  name: typeof VIDEO_PLAYER_EVENTS.Opened;
  properties: BetaVideoOpenedProps;
} {
  return {
    name: VIDEO_PLAYER_EVENTS.Opened,
    properties: { source: opened.source, board_name: opened.boardName, is_own: opened.isOwn },
  };
}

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
