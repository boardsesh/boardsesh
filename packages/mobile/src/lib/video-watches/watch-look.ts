import type { ClimbVideoWatchInput } from '@boardsesh/graphql/operations/climb-video-watches';

/** One look at one video, as it goes to the server. Without the fields after `watchedAt` it says only that they watched. */
export type Look = ClimbVideoWatchInput;

/** Two reports of the player are 50 ms apart. Further than this it did not play, it jumped. */
const FURTHEST_STEP = 1;

/** The video in front of them, and the account that is watching it. */
type Armed = { videoId: string; generation: number };
type OpenLook = {
  furthest: number;
  watched: number;
  replays: number;
  isSlowed: boolean;
  openedClimb: boolean;
  putOnBoard: boolean;
  /** The Allow this look started under. Null from the first moment there is none, or another one. */
  allow: string | null;
  forgetConsent: () => void;
};

export type WatchLookIO = {
  now: () => number;
  /** The Allow under which how they watch may be kept now. Null when it may not, undefined when nobody knows yet. */
  detailAllow: () => string | null | undefined;
  /** Calls when that may have changed. */
  onConsent: (listener: () => void) => () => void;
  keep: (look: Look, generation: number) => void;
};

/**
 * What one climber sees of one video while it is in front of them. It hears every report the player makes
 * anyway, and only adds up numbers: no state, so nothing draws because of it.
 *
 * All times come from the video's own clock. The phone's can jump, and it goes on while a video loads.
 */
export class WatchLook {
  private armed: Armed | null = null;
  private open: OpenLook | null = null;
  /** Where the video was when it last played on. Null after a jump or a stop. */
  private last: number | null = null;

  constructor(private readonly io: WatchLookIO) {}

  /** The video is in front of them. The look starts once it really plays. */
  arm(videoId: string, generation: number) {
    this.armed = { videoId, generation };
  }

  /** They swiped on or closed it. */
  disarm() {
    this.end();
    this.armed = null;
  }

  /** For `useDeck`: every report of the player. `isSteady` is false where it jumped or stands still. */
  hear = (at: number, isSteady: boolean, rate: number) => {
    const { last } = this;
    this.last = isSteady ? at : null;
    if (!isSteady || last === null || at <= last || at - last > FURTHEST_STEP || !this.armed) {
      return;
    }
    const open = (this.open ??= this.start());
    open.watched += (at - last) / rate;
    open.furthest = Math.max(open.furthest, at);
    open.isSlowed ||= rate < 1;
  };

  /** It is at its end, and starts over from there. */
  replay(end: number) {
    const { open } = this;
    if (open) {
      open.replays += 1;
      open.furthest = Math.max(open.furthest, end);
    }
  }

  did(what: 'openedClimb' | 'putOnBoard') {
    if (this.open) {
      this.open[what] = true;
    }
  }

  /** The look is over. The next one starts when the video plays on. */
  end() {
    const { armed, open } = this;
    this.open = null;
    if (!armed || !open) {
      return;
    }
    open.forgetConsent();
    const look: Look = { id: armed.videoId, watchedAt: new Date(this.io.now()).toISOString() };
    const { furthest, watched, replays, isSlowed: slowedDown, openedClimb, putOnBoard } = open;
    this.io.keep(
      open.allow !== null && this.io.detailAllow() === open.allow
        ? {
            ...look,
            furthestMs: Math.round(furthest * 1000),
            watchedMs: Math.round(watched * 1000),
            replays,
            slowedDown,
            openedClimb,
            putOnBoard,
          }
        : look,
      armed.generation,
    );
  }

  private start(): OpenLook {
    const open: OpenLook = {
      furthest: 0,
      watched: 0,
      replays: 0,
      isSlowed: false,
      openedClimb: false,
      putOnBoard: false,
      allow: this.io.detailAllow() ?? null,
      // Off and on again during a look is still off for this look. Not known is neither: a glance at the
      // notifications has the app ask for their answer again, and `end` wants to know it.
      forgetConsent: this.io.onConsent(() => {
        const now = this.io.detailAllow();
        if (now !== undefined && now !== open.allow) {
          open.allow = null;
        }
      }),
    };
    return open;
  }
}
