import type { Side } from '@boardsesh/video-compare';
import { CENTRED_CROP, type ComparedClimb, type ComparedVideo, type Comparison } from './comparison';

/** A video as the phone's picker hands it over: a copy in the app's cache, measured the way it is watched. */
export type PickedVideo = {
  uri: string;
  seconds: number;
  width: number;
  height: number;
  /** How large the file is, or null when the phone doesn't say. */
  bytes: number | null;
};

/** The same file reads the same every time. This only covers rounding on the way through storage. */
const SAME_LENGTH = 0.02;

type PickerAsset = { uri: string; width: number; height: number; duration?: number | null; fileSize?: number | null };

/** A picked file as a video to compare, or null when it has no length or size to go by. */
export function usableVideo({ uri, width, height, duration, fileSize }: PickerAsset): PickedVideo | null {
  const seconds = (duration ?? 0) / 1000;
  return seconds > 0 && width > 0 && height > 0 ? { uri, seconds, width, height, bytes: fileSize || null } : null;
}

/**
 * The size in bytes tells apart two clips that were cut to the same length. Without it we can't be
 * sure, and a new comparison is better than moves that were lined up on other footage.
 */
const isSameVideo = (saved: ComparedVideo, picked: PickedVideo) =>
  saved.bytes !== null &&
  saved.bytes === picked.bytes &&
  Math.abs(saved.seconds - picked.seconds) <= SAME_LENGTH &&
  saved.width === picked.width &&
  saved.height === picked.height;

export type PickedPair = Record<Side, PickedVideo>;

type NewComparison = {
  id: string;
  owner: string;
  climb: ComparedClimb;
  /** In the order they were picked. */
  picked: readonly [PickedVideo, PickedVideo];
  /** This climber's comparisons. One of the same two videos keeps the moves they lined up. */
  known: readonly Comparison[];
  now: number;
};

/**
 * What to save for two videos that were just picked: a new comparison, or an
 * earlier one of the same two videos, whose copies the phone may have cleared.
 * The names under `videos` still have to be filled in with the kept files.
 */
export function comparisonFor({ id, owner, climb, picked, known, now }: NewComparison): {
  comparison: Comparison;
  pair: PickedPair;
  restored: boolean;
} {
  const [first, second] = picked;
  const orders: PickedPair[] = [
    { a: first, b: second },
    { a: second, b: first },
  ];
  const onThisClimb = known.filter(
    (saved) => saved.climb.uuid === climb.uuid && saved.climb.boardName === climb.boardName,
  );
  for (const saved of onThisClimb) {
    const pair = orders.find(({ a, b }) => isSameVideo(saved.videos.a, a) && isSameVideo(saved.videos.b, b));
    if (pair) {
      return { comparison: { ...saved, climb, savedAt: now }, pair, restored: true };
    }
  }
  const video = ({ seconds, width, height, bytes }: PickedVideo): ComparedVideo => ({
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
    other: { kind: 'try' },
    climb,
    // Two tries of your own were most likely filmed from about the same spot.
    mode: 'ghost',
    videos: { a: video(first), b: video(second) },
    moves: [],
    savedAt: now,
  };
  return { comparison, pair: orders[0], restored: false };
}
