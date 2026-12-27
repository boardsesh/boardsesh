import { betaLinkIdentity } from '@boardsesh/shared-schema';
import type { LinedUpMove, Side } from '@boardsesh/video-compare';

/** Which part of a video fills its half of the screen: a focus point as a share of the video, and a zoom. */
export type VideoCrop = { x: number; y: number; zoom: number };

export const CENTRED_CROP: VideoCrop = { x: 0.5, y: 0.5, zoom: 1 };

export type CompareMode = 'split' | 'ghost';

export type ComparedVideo = {
  /** The library keeps ownership. The same trim reopens the same clock, even if the asset moves. */
  attempt?: {
    id: string;
    startMs: number;
    /** Of a video that stays in their own photos. Opaque: another one says that they changed it there. */
    version?: string;
  };
  /** A name in the comparison cache, never a path. Empty on a borrowed side. */
  file: string;
  seconds: number;
  width: number;
  height: number;
  /** Tells it apart from another video of the same length. Null when the phone didn't say. */
  bytes: number | null;
  flipped: boolean;
  crop: VideoCrop;
};

export type ComparedClimb = {
  boardName: string;
  uuid: string;
  name: string;
  difficulty: string | null;
  angle: number | null;
};

/** Who is on side `b`: another try by the same climber, or somebody else. */
export type ComparedWith =
  | { kind: 'try' }
  | {
      kind: 'climber';
      /** As it is shown: a reel's poster keeps their @. */
      name: string | null;
      /** The reel's own page, when their video was saved from one. */
      reel: string | null;
      /** The id of their video, when it was posted here. */
      video?: string;
    };

const reelIdentity = ({ reel }: { reel: string | null }) => (reel === null ? null : betaLinkIdentity(reel));

/** Whether both are the climber's own tries, or both are of the same video by somebody else. */
export const isSameOther = (one: ComparedWith, another: ComparedWith): boolean =>
  one.kind === 'climber' && another.kind === 'climber'
    ? reelIdentity(one) === reelIdentity(another) && one.video === another.video
    : one.kind === another.kind;

/**
 * Whether this pair may leave the phone when they tap Share: only with two tries of their own. Somebody else's video
 * is theirs to share, and a reel was saved to watch.
 */
export const isOwnPair = ({ other }: { other: ComparedWith }): boolean => other.kind === 'try';

/**
 * Two videos of one climb and the moves lined up between them. It lives on this phone only: neither the videos nor
 * this record are ever sent to our servers. A pair of their own can become a video that they share themselves.
 */
export type Comparison = {
  version: 1;
  id: string;
  /** The account that made it. Nobody else who signs in on this phone gets to see it. */
  owner: string;
  /** Side `a` is always the climber's own try. */
  other: ComparedWith;
  climb: ComparedClimb;
  mode: CompareMode;
  rate?: number;
  videos: Record<Side, ComparedVideo>;
  moves: LinedUpMove[];
  savedAt: number;
};

/** What the climber can change while watching. */
export type ComparisonChange = Partial<Pick<Comparison, 'mode' | 'moves' | 'rate'>> & {
  videos?: Partial<Comparison['videos']>;
};
