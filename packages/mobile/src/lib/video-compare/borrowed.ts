import type { Side } from '@boardsesh/video-compare';
import { isSameVideo, readVersion } from '../attempts/link-version';
import { filmedMsOf, type Attempt } from '../attempts/types';
import { CENTRED_CROP, type ComparedVideo, type Comparison } from './comparison';
import { SAME_LENGTH_MEASURED_AGAIN, type PickedVideo } from './new-comparison';

/** An attempt as a video to compare. The library keeps the file, so there is none for Compare to take over. */
export const borrowed = (attempt: Attempt) => {
  const { id, startMs, endMs, width, height, bytes, version } = attempt;
  return {
    uri: '',
    attempt: { id, startMs, ...(version === undefined ? {} : { version }) },
    seconds: (endMs - startMs) / 1000,
    width,
    height,
    bytes,
    filmedMs: filmedMsOf(attempt),
  };
};

/**
 * What we filmed goes to their photos unedited. Without a version from before, it was changed since when the phone
 * says that it is edited, or when it ends before what they compared. Android never says the first.
 */
function isEdited({ attempt, seconds }: ComparedVideo, now: Attempt & { version: string }) {
  if (attempt?.version) {
    return !isSameVideo(attempt.version, now.version);
  }
  const comparedTo = (attempt?.startMs ?? 0) / 1000 + seconds;
  return readVersion(now.version)?.edited === true || comparedTo > now.durationMs / 1000 + SAME_LENGTH_MEASURED_AGAIN;
}

const hasVersion = (now: Attempt | undefined): now is Attempt & { version: string } => !!now?.version;

function follow(saved: ComparedVideo, now: Attempt | undefined): { video: ComparedVideo; keepsMoves: boolean } {
  if (!saved.attempt || !hasVersion(now) || saved.attempt.version === now.version) {
    return { video: saved, keepsMoves: true };
  }
  const { uri: _none, filmedMs: _filmed, ...video }: PickedVideo = borrowed(now);
  if (isEdited(saved, now)) {
    return { video: { ...saved, ...video, crop: CENTRED_CROP }, keepsMoves: false };
  }
  if (saved.attempt.version) {
    return { video: saved, keepsMoves: true };
  }
  // It was still a file of ours when they compared it. From here on an edit in their photos shows.
  const attempt = { ...saved.attempt, version: now.version };
  const isSameCut =
    saved.attempt.startMs === now.startMs && Math.abs(saved.seconds - video.seconds) <= SAME_LENGTH_MEASURED_AGAIN;
  return { video: { ...saved, attempt, seconds: isSameCut ? video.seconds : saved.seconds }, keepsMoves: true };
}

/**
 * The comparison after the climber changed one of its videos in their photos. The moves were lined up on what it
 * was before, and the same second is another moment now, so they go. The same object when there is nothing to save.
 */
export function followEdits(comparison: Comparison, now: Partial<Record<Side, Attempt>>): Comparison {
  const a = follow(comparison.videos.a, now.a);
  const b = follow(comparison.videos.b, now.b);
  if (a.video === comparison.videos.a && b.video === comparison.videos.b) {
    return comparison;
  }
  const moves = a.keepsMoves && b.keepsMoves ? comparison.moves : [];
  return { ...comparison, videos: { a: a.video, b: b.video }, moves };
}
