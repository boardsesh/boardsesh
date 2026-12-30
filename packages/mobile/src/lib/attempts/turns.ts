import type { VideoTrim } from '@boardsesh/video-edit';
import type { ReviewClip } from './review';

/** All times belong to the original movie. A cue is never a saved trim. */
export type TurnBreak = { at: number; before?: number; after?: number };
/** A cached batch result travels with the exact timeline that supplied the cues. */
export type TurnSuggestions = { breaks: readonly TurnBreak[]; openedMs?: number };
export type TurnReading = Record<string, number> | 'cooling' | undefined;
export type TurnResult = readonly TurnBreak[] | 'cooling' | 'failed';

/** What was found in `source` is still about this video. */
export function sameTurnSource(clip: ReviewClip, source: ReviewClip) {
  return (
    !clip.missing &&
    clip.id === source.id &&
    clip.addedAt === source.addedAt &&
    clip.version === source.version &&
    clip.sourceRevision === source.sourceRevision &&
    clip.durationMs === source.durationMs &&
    clip.link === source.link
  );
}

export function turnBreaks(raw: TurnReading, duration: number): TurnResult {
  if (raw === 'cooling' || raw?.cooling === 1) {
    return 'cooling';
  }
  if (
    !raw ||
    raw.unavailable ||
    !Number.isSafeInteger(duration) ||
    duration < 2000 ||
    !Number.isSafeInteger(raw.durationMs) ||
    Math.abs(raw.durationMs - duration) > 1 ||
    !Number.isSafeInteger(raw.count) ||
    raw.count < 0 ||
    raw.count > duration / 5000 ||
    Object.keys(raw).length !== 2 + 3 * raw.count
  ) {
    return 'failed';
  }
  const breaks: TurnBreak[] = [];
  let previous = 0;
  for (let index = 0; index < raw.count; index++) {
    const before = raw['before' + index];
    const at = raw['split' + index];
    const after = raw['after' + index];
    if (
      ![before, at, after].every(Number.isSafeInteger) ||
      before < previous ||
      at - before < 2500 ||
      after - at < 2500 ||
      after >= duration
    ) {
      return 'failed';
    }
    breaks.push({ before, at, after });
    previous = after;
  }
  return breaks;
}

export function turnRanges(breaks: readonly TurnBreak[], duration: number): VideoTrim[] {
  const points = [0, ...breaks.map((mark) => mark.at), duration];
  return points.slice(1).map((endMs, index) => ({ startMs: points[index], endMs }));
}

/** Seconds into the part, for playback only. Keep at least five seconds to watch.
 * The first part has only a late reach. In later parts use the return after the
 * preceding break, so another effort in the same part doesn't hide the first. */
export function turnPreviewStart(part: VideoTrim, breaks: readonly TurnBreak[], index: number): number {
  const { startMs, endMs } = part;
  const cue = index === 0 ? breaks[0]?.before : breaks[index - 1]?.after;
  if (cue === undefined || !Number.isSafeInteger(cue) || cue < startMs || cue >= endMs) {
    return 0;
  }
  // Allow time for a short first try even if the scanner picked up a retry.
  const leadMs = index === 0 ? 5000 : 1500;
  return Math.max(0, Math.min(endMs - 5000, cue - leadMs) - startMs) / 1000;
}

export function turnKey({ startMs, endMs }: VideoTrim) {
  return startMs + '-' + endMs;
}

/** Times refer to the original recording. Join can remove a nearby break before retrying. */
export function splitAt(breaks: readonly TurnBreak[], duration: number, seconds: number) {
  const at = Math.round(seconds * 1000);
  if (
    !Number.isSafeInteger(at) ||
    at < 1000 ||
    duration - at < 1000 ||
    breaks.some((mark) => Math.abs(mark.at - at) < 1000)
  ) {
    return undefined;
  }
  const index = breaks.filter((mark) => mark.at < at).length;
  return { breaks: [...breaks.slice(0, index), { at }, ...breaks.slice(index)], index };
}

/** Show who was on either side instead of looping over an empty wall.
 * A nearby manual split may have moved the cue outside the current range. */
export function turnLoop(range: VideoTrim, cue?: number): readonly [number, number] {
  const { startMs, endMs } = range;
  if (cue === undefined || cue < startMs || cue > endMs) {
    return [startMs / 1000, endMs / 1000];
  }
  const start = Math.max(startMs, Math.min(cue - 1250, endMs - 2500));
  return [start / 1000, Math.min(endMs, start + 2500) / 1000];
}
