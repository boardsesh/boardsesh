import type { LoggedTick, ReviewMatch } from './match-clips';
import type { FiledLog, ReviewClip } from './review';
import type { Attempt } from './types';

type Outcome = Attempt['outcome'];
/** Only the logbook labels a video. A guess from the model is a hint until the climber taps. */
export type OutcomeSuggestion = {
  outcome: Outcome;
  source: 'log' | 'model';
  confidence?: number;
  /** The scan disagreed or couldn't verify the video. The logbook keeps its label. */
  isDisputed?: true;
  /** This try was inferred from a later take of the same logged send. */
  laterSendId?: string;
  /** Another unanswered video started before this same log. Timing alone picked this send. */
  hasOtherTake?: true;
};
/**
 * The slot for judging a recording by its picture, on the phone. Returns null
 * when it is not sure enough. The logbook always comes first.
 */
export type OutcomePredictor = (clip: ReviewClip) => { outcome: Outcome; confidence: number } | null;

type Take = { id: string; start: number; outcome: Outcome | null; needsConfirmation?: true };

/** A partial Save can remove the last take, or a copy with the very same start. */
function hasFiledAttempt(filed: FiledLog | undefined, start: number, at: number) {
  for (const filmed of filed?.attempts ?? []) {
    if (start <= filmed && filmed <= at) {
      return true;
    }
  }
  return false;
}

/**
 * One log covers every try at a climb, so only one of its recordings can be the send.
 */
function fromLog(takes: Take[], { at, status }: LoggedTick, filed?: FiledLog) {
  const suggested = new Map<string, Outcome>();
  // People log with the camera still running, so a take only has to start before the log.
  // The log says nothing about one that starts afterwards.
  const before = takes.filter(({ start }) => start <= at).sort((left, right) => left.start - right.start);
  if (status === 'attempt') {
    before.forEach(({ id }) => suggested.set(id, 'try'));
    return suggested;
  }
  const known = filed?.send ?? takes.find(({ outcome }) => outcome === 'send')?.start;
  // A shared recording might belong to another climber. Until the send is
  // accounted for it cannot turn earlier videos into failed attempts.
  if (known === undefined && before.some(({ needsConfirmation, outcome }) => needsConfirmation && !outcome)) {
    return suggested;
  }
  const last = before.at(-1);
  const send = known ?? last?.start ?? at;
  for (const { id, start } of before) {
    if (start < send && status !== 'flash') {
      // A flash had no earlier try, so an earlier video shows something else.
      suggested.set(id, 'try');
    }
  }
  // Neither picker order nor saving the last take as an Attempt identifies the Send.
  if (known === undefined && last && before.at(-2)?.start !== last.start && !hasFiledAttempt(filed, last.start, at)) {
    suggested.set(last.id, 'send');
  }
  return suggested;
}

/**
 * Attempt or send for each recording that has no answer yet. These are only
 * shown until the climber saves. A tapped answer wins, then the logbook, then the model.
 */
export function suggestOutcomes(
  clips: readonly ReviewClip[],
  matches: ReadonlyMap<string, ReviewMatch>,
  logs: ReadonlyMap<string, LoggedTick>,
  filed: ReadonlyMap<string, FiledLog> = new Map(),
  predict?: OutcomePredictor,
): ReadonlyMap<string, OutcomeSuggestion> {
  const byLog = new Map<string, Take[]>();
  for (const clip of clips) {
    const project = clip.project ?? matches.get(clip.id)?.suggested?.project;
    if (project?.tickUuid && clip.filmedMs !== null) {
      const take = {
        id: clip.id,
        start: clip.filmedMs,
        outcome: clip.outcome,
        needsConfirmation: clip.needsConfirmation,
      };
      byLog.set(project.tickUuid, [...(byLog.get(project.tickUuid) ?? []), take]);
    }
  }
  const logged = new Map<string, OutcomeSuggestion>();
  for (const [uuid, takes] of byLog) {
    const log = logs.get(uuid);
    if (log) {
      const proposed = fromLog(takes, log, filed.get(uuid));
      const laterSendId = takes.find((take) => !take.outcome && proposed.get(take.id) === 'send')?.id;
      // A flash has no suggested tries, but an earlier recording can still be the send.
      const hasOtherTake =
        laterSendId && takes.some(({ id, outcome, start }) => id !== laterSendId && !outcome && start <= log.at);
      for (const [id, outcome] of proposed) {
        logged.set(id, {
          outcome,
          source: 'log',
          ...(outcome === 'try' && laterSendId && { laterSendId }),
          ...(id === laterSendId && hasOtherTake && { hasOtherTake: true }),
        });
      }
    }
  }
  const outcomes = new Map<string, OutcomeSuggestion>();
  for (const clip of clips) {
    if (clip.outcome !== null || clip.needsConfirmation) {
      continue;
    }
    const seen = predict?.(clip);
    const proposal = logged.get(clip.id);
    if (proposal) {
      const isDisputed = !!seen && seen.outcome !== proposal.outcome;
      outcomes.set(clip.id, isDisputed ? { ...proposal, isDisputed } : proposal);
    } else if (seen) {
      outcomes.set(clip.id, { ...seen, source: 'model' });
    }
  }
  return outcomes;
}
