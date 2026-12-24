import type { LinedUpMove, Side } from '@boardsesh/video-compare';

/** Which part of a video fills its half of the screen: a focus point as a share of the video, and a zoom. */
export type VideoCrop = { x: number; y: number; zoom: number };

export const CENTRED_CROP: VideoCrop = { x: 0.5, y: 0.5, zoom: 1 };

export type CompareMode = 'split' | 'ghost';

export type ComparedVideo = {
  /** A name in the comparison folder, never a path: iOS moves the app's folder between updates. */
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

/**
 * Two videos of one climb and the moves lined up between them. It lives on this
 * phone only: neither the videos nor this record are ever sent anywhere.
 */
export type Comparison = {
  version: 1;
  id: string;
  /** The account that made it. Nobody else who signs in on this phone gets to see it. */
  owner: string;
  /** Side `a` is always the climber's own try. `b` is another try, or someone else. */
  other: { kind: 'try' } | { kind: 'climber'; name: string | null };
  climb: ComparedClimb;
  mode: CompareMode;
  videos: Record<Side, ComparedVideo>;
  moves: LinedUpMove[];
  savedAt: number;
};

/** What the climber can change while watching. */
export type ComparisonChange = Partial<Pick<Comparison, 'mode' | 'moves'>> & {
  videos?: Partial<Comparison['videos']>;
};
