import type { Side } from '@boardsesh/video-compare';
import { isSameVideo, readVersion } from '../attempts/link-version';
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

/** What we filmed goes to their photos unedited, so without a version from before, an edited one was changed since. */
const isEdited = (before: string | undefined, now: string) =>
  before ? !isSameVideo(before, now) : readVersion(now)?.edited === true;

function follow(saved: ComparedVideo, now: Attempt | undefined): ComparedVideo {
  if (!saved.attempt || !now?.version || saved.attempt.version === now.version) {
    return saved;
  }
  if (!isEdited(saved.attempt.version, now.version)) {
    // It was still a file of ours when they compared it. From here on an edit in their photos shows.
    return saved.attempt.version ? saved : { ...saved, attempt: { ...saved.attempt, version: now.version } };
  }
  const { uri: _none, ...video }: PickedVideo = borrowed(now);
  return { ...saved, ...video, crop: CENTRED_CROP };
}

/**
 * The comparison after the climber changed one of its videos in their photos. The moves were lined up on what it
 * was before, and the same second is another moment now, so they go. The same object when there is nothing to save.
 */
export function followEdits(comparison: Comparison, now: Partial<Record<Side, Attempt>>): Comparison {
  const a = follow(comparison.videos.a, now.a);
  const b = follow(comparison.videos.b, now.b);
  if (a === comparison.videos.a && b === comparison.videos.b) {
    return comparison;
  }
  const hasChanged = ([side, video]: [Side, ComparedVideo]) => {
    const [before, after] = [comparison.videos[side].attempt?.version, video.attempt?.version];
    return after !== undefined && isEdited(before, after);
  };
  const keepsMoves = !hasChanged(['a', a]) && !hasChanged(['b', b]);
  return { ...comparison, videos: { a, b }, moves: keepsMoves ? comparison.moves : [] };
}
