import type { LinkedVideo } from '../../../modules/video-intake/src/library-contract';

/** A video of ours that this phone can't find. */
export type LostVideo = { id: string; filmedMs: number | null; durationMs: number; width: number; height: number };

/** Two phones can measure the same video a frame apart. */
const lengthMs = 50;
/** Some phones only keep whole seconds of when a video was filmed. */
const filmedWithinMs = 2_000;

type Shape = Pick<LostVideo, 'durationMs' | 'width' | 'height'>;

/** Could be the same video, going by its length and size. */
export const isNear = (one: Shape, other: Shape) =>
  Math.abs(one.durationMs - other.durationMs) <= lengthMs &&
  ((one.width === other.width && one.height === other.height) ||
    (one.width === other.height && one.height === other.width));

/** How far apart they were filmed, or null when they can't be the same video. Infinite when nobody knows when. */
function apart(lost: LostVideo, { takenMs, version }: LinkedVideo): number | null {
  if (!isNear(lost, version)) {
    return null;
  }
  if (lost.filmedMs === null || takenMs === null) {
    return Infinity;
  }
  const distance = Math.abs(lost.filmedMs - takenMs);
  return distance <= filmedWithinMs ? distance : null;
}

/**
 * Which of ours each picked video is, by its length, its size and when it was filmed. The nearest ones first, and
 * each only once. Without a time only the one that nothing else could be: a wrong video is worse than none.
 */
export function matchVideos(videos: readonly LinkedVideo[], lost: readonly LostVideo[]): (string | null)[] {
  const pairs = videos.flatMap((video, index) =>
    lost.flatMap((one) => {
      const distance = apart(one, video);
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
