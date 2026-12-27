import type { Side } from '@boardsesh/video-compare';
import { isSameVideo as isSameVersion } from '../attempts/link-version';
import {
  CENTRED_CROP,
  isSameOther,
  type ComparedClimb,
  type ComparedVideo,
  type ComparedWith,
  type Comparison,
} from './comparison';

/** A video as the phone's picker hands it over: a copy in the app's cache, measured the way it is watched. */
export type PickedVideo = {
  uri: string;
  attempt?: ComparedVideo['attempt'];
  seconds: number;
  width: number;
  height: number;
  /** How large the file is, or null when the phone doesn't say. */
  bytes: number | null;
  /** For a video from the library. A picked file says it itself. */
  filmedMs?: number | null;
};

/** The same file reads the same every time. This only covers rounding on the way through storage. */
const SAME_LENGTH = 0.02;
/** The phone measures a file of ours a little differently once it is in their photos. */
export const SAME_LENGTH_MEASURED_AGAIN = 0.5;

type PickerAsset = { uri: string; width: number; height: number; duration?: number | null; fileSize?: number | null };

/** A picked file as a video to compare, or null when it has no length or size to go by. */
export function usableVideo({ uri, width, height, duration, fileSize }: PickerAsset): PickedVideo | null {
  const seconds = (duration ?? 0) / 1000;
  return seconds > 0 && width > 0 && height > 0 ? { uri, seconds, width, height, bytes: fileSize || null } : null;
}

/**
 * The size in bytes tells apart two clips that were cut to the same length. Without it we can't be
 * sure, and a new comparison is better than moves that were lined up on other footage.
 * A linked video has no size here that says anything, and its version does the same.
 */
const isSameFile = (saved: ComparedVideo, picked: PickedVideo) =>
  saved.attempt?.version || picked.attempt?.version
    ? isSameVersion(saved.attempt?.version, picked.attempt?.version)
    : saved.bytes !== null && saved.bytes === picked.bytes;

const lengthSlack = (saved: ComparedVideo, picked: PickedVideo) =>
  !saved.attempt?.version && picked.attempt?.version ? SAME_LENGTH_MEASURED_AGAIN : SAME_LENGTH;

const isSameVideo = (saved: ComparedVideo, picked: PickedVideo) =>
  saved.attempt?.id === picked.attempt?.id &&
  saved.attempt?.startMs === picked.attempt?.startMs &&
  isSameFile(saved, picked) &&
  Math.abs(saved.seconds - picked.seconds) <= lengthSlack(saved, picked) &&
  saved.width === picked.width &&
  saved.height === picked.height;

export type PickedPair = Record<Side, PickedVideo>;

type NewComparison = {
  id: string;
  owner: string;
  climb: ComparedClimb;
  /** Two tries in the order they were picked, or the climber's own and then somebody else's. */
  picked: readonly [PickedVideo, PickedVideo];
  other: ComparedWith;
  /** This climber's comparisons. One of the same two videos keeps the moves they lined up. */
  known: readonly Comparison[];
  now: number;
};

/**
 * What to save for two videos that were just picked: a new comparison, or an
 * earlier one of the same two videos, whose copies the phone may have cleared.
 * The names under `videos` still have to be filled in with the kept files.
 */
export function comparisonFor({ id, owner, climb, picked, other, known, now }: NewComparison): {
  comparison: Comparison;
  pair: PickedPair;
  restored: boolean;
} {
  const [first, second] = picked;
  const asPicked: PickedPair = { a: first, b: second };
  const own = other.kind === 'try';
  // Which of two tries came first says nothing. Whose video is whose does.
  const orders = own ? [asPicked, { a: second, b: first }] : [asPicked];
  // Plenty of reels are exactly 15 or 30 seconds long, so the same length doesn't make it the same reel.
  const candidates = known.filter(
    (saved) =>
      saved.owner === owner &&
      saved.climb.uuid === climb.uuid &&
      saved.climb.boardName === climb.boardName &&
      isSameOther(saved.other, other),
  );
  for (const saved of candidates) {
    const pair = orders.find(({ a, b }) => isSameVideo(saved.videos.a, a) && isSameVideo(saved.videos.b, b));
    if (pair) {
      return {
        comparison: { ...saved, other, climb, savedAt: now },
        pair,
        restored: true,
      };
    }
  }
  const video = ({ seconds, width, height, bytes, attempt }: PickedVideo): ComparedVideo => ({
    ...(attempt ? { attempt } : {}),
    file: '',
    seconds,
    width,
    height,
    bytes,
    flipped: false,
    crop: CENTRED_CROP,
  });
  const comparison: Comparison = {
    version: 1,
    id,
    owner,
    other,
    climb,
    // Two tries of your own were most likely filmed from about the same spot. Somebody else's were not.
    mode: own ? 'ghost' : 'split',
    videos: { a: video(first), b: video(second) },
    moves: [],
    savedAt: now,
  };
  return { comparison, pair: asPicked, restored: false };
}
