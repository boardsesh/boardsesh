import type { LinkedVideo, OpenVideo } from '../../../modules/video-intake/src/library-contract';

/** A video of ours that this phone can't find. */
export type LostVideo = { id: string; filmedMs: number | null; durationMs: number; width: number; height: number };

/** Two phones can measure the same video a frame apart. */
export const withinFrame = (firstMs: number, secondMs: number) => Math.abs(firstMs - secondMs) <= 50;

/** A larger difference needs native proof that Photos lists this exact edit at slow speed.
 * This checks the timeline only. The asset and edit still need a separate revision check. */
export function matchesPlayback(listed: number, { durationMs: opened, slowMotionDurationMs }: OpenVideo) {
  return (
    Number.isSafeInteger(listed) &&
    listed > 0 &&
    Number.isSafeInteger(opened) &&
    opened > 0 &&
    (withinFrame(listed, opened) || (slowMotionDurationMs === listed && opened < listed))
  );
}

/** Reopen the same normal-speed timeline for the player and the cutter.
 * Manual splits without a verified opening still need millisecond agreement. */
export function samePlayback(listed: number, expected: number | undefined, video: OpenVideo) {
  return (
    matchesPlayback(listed, video) &&
    (expected === undefined ? Math.abs(video.durationMs - listed) <= 1 : video.durationMs === expected)
  );
}

/** Some phones only keep whole seconds of when a video was filmed. */
const filmedWithinMs = 2_000;

type Shape = Pick<LostVideo, 'durationMs' | 'width' | 'height'>;

/** Could be the same video, going by its length and size. */
export const isNear = (one: Shape, other: Shape) =>
  withinFrame(one.durationMs, other.durationMs) &&
  ((one.width === other.width && one.height === other.height) ||
    (one.width === other.height && one.height === other.width));

/** The same video in another place, told by its length, its size and a time that both have. */
export const isSameFilm = (one: Shape & { filmedMs: number | null }, other: Shape & { filmedMs: number | null }) =>
  one.filmedMs !== null &&
  other.filmedMs !== null &&
  Math.abs(one.filmedMs - other.filmedMs) <= filmedWithinMs &&
  isNear(one, other);

/** How far apart they were filmed, or null when they can't be the same video. Infinite when nobody knows when. */
function apart(lost: LostVideo, { takenMs, version }: LinkedVideo, isSearch: boolean): number | null {
  if (!isNear(lost, version)) {
    return null;
  }
  if (lost.filmedMs === null || takenMs === null) {
    // When only one of them has a time, it is one of ours only because the climber says that they look for those.
    return isSearch || lost.filmedMs === takenMs ? Infinity : null;
  }
  const distance = Math.abs(lost.filmedMs - takenMs);
  return distance <= filmedWithinMs ? distance : null;
}

/**
 * Which of ours each picked video is, by its length, its size and when it was filmed. The nearest ones first, and
 * each only once. Without a time only the one that nothing else could be: a wrong video is worse than none.
 * `isSearch`: they are looking for ours, and not bringing in new ones.
 */
export function matchVideos(
  videos: readonly LinkedVideo[],
  lost: readonly LostVideo[],
  isSearch: boolean,
): (string | null)[] {
  const pairs = videos.flatMap((video, index) =>
    lost.flatMap((one) => {
      const distance = apart(one, video, isSearch);
      return distance === null ? [] : [{ index, id: one.id, distance }];
    }),
  );
  const isOnly = ({ index, id }: (typeof pairs)[number]) =>
    pairs.every((other) => (other.index === index) === (other.id === id));
  const matched = videos.map((): string | null => null);
  const taken = new Set<string>();
  for (const pair of [...pairs].sort((one, other) => one.distance - other.distance || one.index - other.index)) {
    const { index, id, distance } = pair;
    if (matched[index] === null && !taken.has(id) && (Number.isFinite(distance) || isOnly(pair))) {
      matched[index] = id;
      taken.add(id);
    }
  }
  return matched;
}
