import type { LoggedTick, ReviewMatch } from './match-clips';
import type { ReviewClip } from './review';
import type { Attempt } from './types';

type Outcome = Attempt['outcome'];
export type OutcomeSuggestion = { outcome: Outcome; source: 'log' | 'model'; confidence?: number };
/**
 * The slot for judging a recording by its picture, on the phone. Returns null
 * when it is not sure enough, which leaves the answer to the logbook.
 */
export type OutcomePredictor = (clip: ReviewClip) => { outcome: Outcome; confidence: number } | null;

type Take = { clip: ReviewClip; start: number };

/** One log covers every try at a climb, so only one of its recordings can be the send. */
function fromLog(takes: Take[], { at, status }: LoggedTick) {
  const suggested = new Map<string, Outcome>();
  if (status === 'attempt') {
    for (const { clip } of takes) {
      suggested.set(clip.id, 'try');
    }
    return suggested;
  }
  // People log with the camera still running, so a take only has to start before the log.
  // One that starts afterwards is a repeat the log says nothing about.
  const before = takes.filter(({ start }) => start <= at).sort((left, right) => left.start - right.start);
  const marked = before.findIndex(({ clip }) => clip.outcome === 'send');
  const send = marked < 0 ? before.length - 1 : marked;
  for (const [index, { clip }] of before.entries()) {
    if (index === send) {
      suggested.set(clip.id, 'send');
    } else if (index < send && status !== 'flash') {
      // A flash had no earlier try, so an earlier video shows something else.
      suggested.set(clip.id, 'try');
    }
  }
  return suggested;
}

/**
 * Attempt or send for each recording that has no answer yet. These are only
 * shown until the climber saves, and a tapped answer always wins.
 */
export function suggestOutcomes(
  clips: readonly ReviewClip[],
  matches: ReadonlyMap<string, ReviewMatch>,
  logs: ReadonlyMap<string, LoggedTick>,
  predict?: OutcomePredictor,
): ReadonlyMap<string, OutcomeSuggestion> {
  const byLog = new Map<string, Take[]>();
  for (const clip of clips) {
    const project = clip.project ?? matches.get(clip.id)?.suggested?.project;
    if (project?.tickUuid && clip.filmedMs !== null) {
      byLog.set(project.tickUuid, [...(byLog.get(project.tickUuid) ?? []), { clip, start: clip.filmedMs }]);
    }
  }
  const logged = new Map<string, Outcome>();
  for (const [uuid, takes] of byLog) {
    const log = logs.get(uuid);
    if (log) {
      for (const [id, outcome] of fromLog(takes, log)) {
        logged.set(id, outcome);
      }
    }
  }
  const outcomes = new Map<string, OutcomeSuggestion>();
  for (const clip of clips) {
    if (clip.outcome !== null) {
      continue;
    }
    const judged = predict?.(clip);
    const outcome = logged.get(clip.id);
    if (judged) {
      outcomes.set(clip.id, { ...judged, source: 'model' });
    } else if (outcome) {
      outcomes.set(clip.id, { outcome, source: 'log' });
    }
  }
  return outcomes;
}
