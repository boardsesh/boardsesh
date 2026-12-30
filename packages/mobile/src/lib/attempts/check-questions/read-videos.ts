import type { ReviewClip } from '../review';
import { groupReadings, readClips, type ReadClip } from '../review-groups';
import { suggestOutcomes } from '../suggest-outcome';
import type { AttemptProject } from '../types';
import type { CheckContext, CheckVideo, LogTakes } from './types';

/** In the order they were filmed. Those without a time come last, the first that came in first. */
function byFilmingTime(left: ReviewClip, right: ReviewClip) {
  const [from, to] = [left.filmedMs ?? Infinity, right.filmedMs ?? Infinity];
  return from === to ? left.addedAt - right.addedAt : from - to;
}

/** By the uuid of the log. A video without a filming time is one of its videos too. */
function takesOfLogs(readings: readonly ReadClip[], { logs, filed }: CheckContext) {
  const inReview = new Map<string, ReviewClip[]>();
  for (const { clip, project } of readings) {
    if (project?.tickUuid) {
      inReview.set(project.tickUuid, [...(inReview.get(project.tickUuid) ?? []), clip]);
    }
  }
  const takes = new Map<string, LogTakes>();
  for (const [uuid, clips] of inReview) {
    const status = logs.get(uuid)?.status;
    const saved = filed?.get(uuid);
    const pointedOut = clips.filter(({ outcome, isPutBack }) => outcome === 'send' && !isPutBack);
    const sends = pointedOut.map(({ filmedMs }) => filmedMs ?? -Infinity);
    const isConfirmed = sends.length > 0 || (saved?.send !== undefined && !saved.isSendUnconfirmed);
    if (saved?.send !== undefined) {
      // 0 stands for a send without a filming time.
      sends.push((saved.firstSend ?? saved.send) || -Infinity);
    }
    if (status) {
      takes.set(uuid, {
        status,
        isOnlyTake: clips.length === 1 && saved?.send === undefined && !saved?.hasTry && !saved?.attempts?.size,
        ...(isConfirmed && { firstSend: Math.min(...sends) }),
      });
    }
  }
  return takes;
}

/** What the matcher, the logbook and the finish check say about each video now, answers included. */
export function readVideos(videos: readonly ReviewClip[], context: CheckContext): CheckVideo[] {
  const { matches, logs, filed, readScan, predict, playbackLengths, turns } = context;
  const clips = [...videos].sort(byFilmingTime);
  const proposed = filed ? suggestOutcomes(clips, matches, logs, filed, predict) : new Map();
  const { hints, defaults } = readScan?.(clips, proposed) ?? { hints: undefined, defaults: proposed };
  const readings = readClips(clips, matches, defaults, hints, playbackLengths);
  const takes = takesOfLogs(readings, context);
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
      log: reading.project?.tickUuid ? takes.get(reading.project.tickUuid) : undefined,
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
 * first log on hand: the log that is missing can be the closer one. After Undo only the climber's own choice counts.
 */
export function isClimbSettled({ reading: { clip, evidence } }: CheckVideo, { since }: CheckContext) {
  return (
    evidence === 'chosen' || (evidence === 'log' && !clip.isPutBack && clip.filmedMs !== null && clip.filmedMs >= since)
  );
}

/**
 * Whether the log itself carries the label it gives this video. An attempt log does. A send log covers every try, and
 * the clock alone never tells which video is the send. So a video is an attempt only when it was filmed before a send
 * that is filed or that the climber pointed out, and it is the send only when the log never had another video.
 *
 * It goes by what is known of the log and not by who is still in review, so filing some of them changes nothing.
 */
export function isLabelBacked({ reading: { clip }, suggestion, log }: CheckVideo) {
  if (!log || suggestion?.source !== 'log') {
    return false;
  }
  if (log.status === 'attempt') {
    return true;
  }
  if (suggestion.outcome === 'send') {
    return log.isOnlyTake;
  }
  return log.firstSend !== undefined && clip.filmedMs !== null && clip.filmedMs < log.firstSend;
}

/** The climber said it, or a log does and nothing speaks against it. */
export function isLabelSettled(video: CheckVideo, context: CheckContext) {
  const { reading, suggestion, scan } = video;
  const { clip, outcome, hint } = reading;
  if (clip.isPutBack) {
    // They took it back, so what it was before is a question again.
    return false;
  }
  if (clip.outcome) {
    return true;
  }
  return (
    outcome !== null &&
    hasLogbook(context) &&
    isLabelBacked(video) &&
    !clip.needsConfirmation &&
    !suggestion?.isDisputed &&
    hint !== 'check' &&
    scan?.priority !== 'check'
  );
}

/**
 * The climber gave both the climb and the result, so no logbook has a say in it. A climb that was matched, a label of
 * a log and a guess are never on the video itself (`CheckContext`).
 */
const isClimbersOwn = ({ reading: { clip } }: CheckVideo) =>
  clip.project !== null && clip.outcome !== null && !clip.isPutBack;

/** Nothing about it is left to ask. */
export const isSettled = (video: CheckVideo, context: CheckContext) =>
  video.reading.isReady &&
  (isClimbersOwn(video) || (hasLogbook(context) && isClimbSettled(video, context) && isLabelSettled(video, context)));
