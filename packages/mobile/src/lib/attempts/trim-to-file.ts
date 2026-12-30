import type { VideoTrim } from '@boardsesh/video-edit';
import type { Reading } from './ending-scan-readings';
import type { ReviewClip, ReviewSave } from './review';
import type { Attempt } from './types';

/** Less than this is not worth a cut that somebody has to see and can take back. */
const LEAST_SAVED_MS = 1000;

/**
 * The cut that a video gets when it is filed, from the check of how it ends. Undefined keeps all of it. The file is
 * never cut: a trim is only a start and an end beside the attempt.
 *
 * What the check saw as the finish always stays, with the seconds before the release and the fall after it. A cut that
 * goes by the finish needs a finish: a send only gets one where the check saw a likely send, because its top could be
 * in the part that goes. `outcome` is null as long as nobody said which it is, or when the climber says it: then the
 * same cut has to be right for both, so that the card can show it before they answer.
 */
export function trimToFile(
  clip: Pick<ReviewClip, 'durationMs' | 'sourceRevision'>,
  reading: Reading | undefined,
  outcome: Attempt['outcome'] | null,
  hasSeveralTries = false,
): VideoTrim | undefined {
  if (
    !reading ||
    hasSeveralTries ||
    // Somebody else was in the picture, so nobody knows whose finish it is.
    reading.bystander ||
    reading.isTrimUsed === false ||
    reading.sourceRevision !== clip.sourceRevision ||
    reading.listedMs !== clip.durationMs
  ) {
    return undefined;
  }
  const lengthMs = reading.playbackMs ?? clip.durationMs;
  const { hint, opening } = reading;
  const isByFinish = hint?.priority === 'possible' || (hint?.priority === 'replay' && outcome === 'try');
  const trim = isByFinish && hint.trim ? holding(hint.trim, hint.loop, lengthMs) : opening;
  return trim && trim.endMs <= lengthMs && lengthMs - (trim.endMs - trim.startMs) >= LEAST_SAVED_MS ? trim : undefined;
}

/** The replay of the finish is in it from start to end. */
function holding(trim: VideoTrim, loop: readonly [number, number] | undefined, lengthMs: number): VideoTrim {
  if (!loop) {
    return trim;
  }
  const [from, until] = loop.map((seconds) => Math.round(seconds * 1000));
  return { startMs: Math.min(trim.startMs, from), endMs: Math.min(lengthMs, Math.max(trim.endMs, until)) };
}

/** A save with that cut. Photos is asked first whether a linked video is still the one that was read. */
export const withTrim = (save: ReviewSave, clip: ReviewClip, trim: VideoTrim | undefined): ReviewSave =>
  trim ? { ...save, trim, ...(clip.link && { trimRevision: clip.sourceRevision }) } : save;

/** The same save for all of the video, for when the cut can't be checked now. */
export function withoutTrim({ trim: _trim, trimRevision, ...save }: ReviewSave): ReviewSave {
  // The length that plays needs that check as well.
  return save.playbackMs === undefined ? save : { ...save, trimRevision };
}

/** How long the part is that a saved video keeps. Null for one that is there in full. */
export const trimmedLength = ({ startMs, endMs, durationMs }: Pick<Attempt, 'startMs' | 'endMs' | 'durationMs'>) =>
  startMs > 0 || endMs < durationMs ? endMs - startMs : null;
