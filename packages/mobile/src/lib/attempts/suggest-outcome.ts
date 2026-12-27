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

type Take = { id: string; start: number; outcome: Outcome | null; needsConfirmation?: true };

/**
 * One log covers every try at a climb, so only one of its recordings can be the send.
 * `filedSend` is when the one already in Your videos was filmed.
 */
function fromLog(takes: Take[], { at, status }: LoggedTick, filedSend?: number) {
  const suggested = new Map<string, Outcome>();
  // People log with the camera still running, so a take only has to start before the log.
  // The log says nothing about one that starts afterwards.
  const before = takes.filter(({ start }) => start <= at).sort((left, right) => left.start - right.start);
  if (status === 'attempt') {
    before.forEach(({ id }) => suggested.set(id, 'try'));
    return suggested;
  }
  const known = filedSend ?? takes.find(({ outcome }) => outcome === 'send')?.start;
  // A shared recording might belong to another climber. Until the send is
  // accounted for it cannot turn earlier videos into failed attempts.
  if (known === undefined && before.some(({ needsConfirmation, outcome }) => needsConfirmation && !outcome)) {
    return suggested;
  }
  const send = known ?? before.at(-1)?.start ?? at;
  for (const { id, start } of before) {
    if (start < send && status !== 'flash') {
      // A flash had no earlier try, so an earlier video shows something else.
      suggested.set(id, 'try');
    }
  }
  const last = before.at(-1);
  if (known === undefined && last) {
    suggested.set(last.id, 'send');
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
  filedSends: ReadonlyMap<string, number> = new Map(),
  predict?: OutcomePredictor,
): ReadonlyMap<string, OutcomeSuggestion> {
  const byLog = new Map<string, Take[]>();
  const judged = new Map<string, OutcomeSuggestion>();
  for (const clip of clips) {
    const seen = clip.outcome === null && !clip.needsConfirmation ? predict?.(clip) : null;
    if (seen) {
      judged.set(clip.id, { ...seen, source: 'model' });
    }
    const project = clip.project ?? matches.get(clip.id)?.suggested?.project;
    if (project?.tickUuid && clip.filmedMs !== null) {
      const take = {
        id: clip.id,
        start: clip.filmedMs,
        outcome: clip.outcome ?? seen?.outcome ?? null,
        needsConfirmation: clip.needsConfirmation,
      };
      byLog.set(project.tickUuid, [...(byLog.get(project.tickUuid) ?? []), take]);
    }
  }
  const logged = new Map<string, Outcome>();
  for (const [uuid, takes] of byLog) {
    const log = logs.get(uuid);
    if (log) {
      for (const [id, outcome] of fromLog(takes, log, filedSends.get(uuid))) {
        logged.set(id, outcome);
      }
    }
  }
  const outcomes = new Map<string, OutcomeSuggestion>();
  for (const clip of clips) {
    if (clip.outcome !== null || clip.needsConfirmation) {
      continue;
    }
    const seen = judged.get(clip.id);
    const outcome = logged.get(clip.id);
    if (seen) {
      outcomes.set(clip.id, seen);
    } else if (outcome) {
      outcomes.set(clip.id, { outcome, source: 'log' });
    }
  }
  return outcomes;
}
