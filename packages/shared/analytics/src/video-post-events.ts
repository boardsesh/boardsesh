// A climber's own video on a climb (mobile, docs/operations/hosted-beta.md). What happens to it on the
// server is counted there. This is what only the phone knows: how long the climber waits for a smaller
// copy of a large video, and how often there is none in the end.
//
// Kept out of SHARED_EVENTS: www posts no videos. Nothing here names a climb, a climber or a file.

export const VIDEO_POST_EVENTS = {
  // The phone made a smaller copy of a large video to send, or tried to. Once per tap on Post.
  MadeSmaller: 'Video Made Smaller',
} as const;

export type VideoPostEventName = (typeof VIDEO_POST_EVENTS)[keyof typeof VIDEO_POST_EVENTS];

/**
 * `made`: the copy was sent. `kept-original`: there was no copy to use, so the picked video was sent, which
 * was small enough. `failed`: nothing was sent. `stopped`: the climber stopped it or left the screen.
 */
export type VideoMadeSmallerOutcome = 'made' | 'kept-original' | 'failed' | 'stopped';

export type VideoMadeSmallerProps = {
  outcome: VideoMadeSmallerOutcome;
  from_mb: number;
  /** Null when no copy was finished. */
  to_mb: number | null;
  /** How much of the clip is kept. */
  clip_seconds: number;
  /** The last try only, so time spent in another app doesn't count. */
  took_ms: number;
};

const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

export function videoMadeSmaller(copy: {
  outcome: VideoMadeSmallerOutcome;
  fromBytes: number;
  toBytes: number | null;
  clipMs: number;
  tookMs: number;
}): { name: typeof VIDEO_POST_EVENTS.MadeSmaller; properties: VideoMadeSmallerProps } {
  return {
    name: VIDEO_POST_EVENTS.MadeSmaller,
    properties: {
      outcome: copy.outcome,
      from_mb: megabytes(copy.fromBytes),
      to_mb: copy.toBytes === null ? null : megabytes(copy.toBytes),
      clip_seconds: Math.round(copy.clipMs / 1000),
      took_ms: Math.round(copy.tookMs),
    },
  };
}
