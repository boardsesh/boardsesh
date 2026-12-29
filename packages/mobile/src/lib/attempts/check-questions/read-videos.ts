import type { ReviewClip } from '../review';
import { groupReadings, readClips } from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';
import type { AttemptProject } from '../types';
import type { CheckContext, CheckVideo } from './types';

/** In the order they were filmed. Those without a time come last, the first that came in first. */
function byFilmingTime(left: ReviewClip, right: ReviewClip) {
  const [from, to] = [left.filmedMs ?? Infinity, right.filmedMs ?? Infinity];
  return from === to ? left.addedAt - right.addedAt : from - to;
}

/** What the matcher, the logbook and the finish check say about each video now, answers included. */
export function readVideos(videos: readonly ReviewClip[], context: CheckContext): CheckVideo[] {
  const { matches, logs, filed, readScan, predict, playbackLengths, turns } = context;
  const clips = [...videos].sort(byFilmingTime);
  const proposed = filed ? suggestOutcomes(clips, matches, logs, filed, predict) : new Map();
  const { hints, defaults } = readScan?.(clips, proposed) ?? { hints: undefined, defaults: proposed };
  const readings = readClips(clips, matches, defaults, hints, playbackLengths);
  const piles = new Map<string, string>();
  for (const { key, clips: pile } of groupReadings(readings, matches, (tickUuid) => logs.get(tickUuid)?.at)) {
    for (const { clip } of pile) {
      piles.set(clip.id, key);
    }
  }
  let previousClimb: AttemptProject | null = null;
  return readings.map((reading) => {
    const { id } = reading.clip;
    const video: CheckVideo = {
      id,
      reading,
      suggestion: defaults.get(id),
      scan: hints?.get(id),
      turns: turns?.get(id),
      pile: piles.get(id) ?? id,
      previousClimb,
    };
    if (isClimbSettled(video, context)) {
      previousClimb = reading.project;
    }
    return video;
  });
}

/** `-Infinity` is all of the logbook. Only `Infinity` (or a number that isn't one) is none of it. */
const hasLogbook = ({ since }: CheckContext) => since < Infinity;

/**
 * The climber chose it, or it is matched to a log. Not when it was only lit, and not when the video is from before the
 * first log on hand: the log that is missing can be the closer one.
 */
export function isClimbSettled({ reading: { clip, evidence } }: CheckVideo, { since }: CheckContext) {
  return evidence === 'chosen' || (evidence === 'log' && clip.filmedMs !== null && clip.filmedMs >= since);
}

/** The climber said it, or a log does and nothing speaks against it. */
export function isLabelSettled({ reading, suggestion, scan }: CheckVideo, context: CheckContext) {
  const { clip, outcome, hint } = reading;
  if (clip.outcome) {
    return true;
  }
  return (
    outcome !== null &&
    hasLogbook(context) &&
    suggestion?.source === 'log' &&
    !clip.needsConfirmation &&
    !suggestion.hasOtherTake &&
    !suggestion.isDisputed &&
    hint !== 'check' &&
    scan?.priority !== 'check'
  );
}
