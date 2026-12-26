import type { Side } from '@boardsesh/video-compare';
import { isSameVideo } from '../attempts/link-version';
import type { Attempt } from '../attempts/types';
import { CENTRED_CROP, type ComparedVideo, type Comparison } from './comparison';
import type { PickedVideo } from './new-comparison';

/** An attempt as a video to compare. The library keeps the file, so there is none for Compare to take over. */
export const borrowed = ({ id, startMs, endMs, width, height, bytes, version }: Attempt) => ({
  uri: '',
  attempt: { id, startMs, ...(version === undefined ? {} : { version }) },
  seconds: (endMs - startMs) / 1000,
  width,
  height,
  bytes,
});

function follow(saved: ComparedVideo, now: Attempt | undefined): ComparedVideo {
  if (!saved.attempt || !now?.version || isSameVideo(saved.attempt.version, now.version)) {
    return saved;
  }
  const { uri: _none, ...video }: PickedVideo = borrowed(now);
  return { ...saved, ...video, crop: CENTRED_CROP };
}

/**
 * The comparison after the climber changed one of its videos in their photos. The moves were lined up on what it
 * was before, and the same second is another moment now, so they go. The same object when nothing changed.
 */
export function followEdits(comparison: Comparison, now: Partial<Record<Side, Attempt>>): Comparison {
  const a = follow(comparison.videos.a, now.a);
  const b = follow(comparison.videos.b, now.b);
  return a === comparison.videos.a && b === comparison.videos.b
    ? comparison
    : { ...comparison, videos: { a, b }, moves: [] };
}
