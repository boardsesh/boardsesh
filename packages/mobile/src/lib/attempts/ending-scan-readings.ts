// What a check of how videos end knows about them, as plain data: one reading per video, and what the readings say
// together about the videos on screen. The run is in `ending-scan-engine.ts` and a screen.

import type { VideoTrim } from '@boardsesh/video-edit';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import type { FileReading, ScanIssue, Skipped } from './read-ending';
import type { ReviewClip } from './review';
import {
  needsAttemptConfirmation,
  openingTrim,
  reconcileEndings,
  reviewEnding,
  reviewOutcome,
  type Ending,
} from './review-groups';
import type { OutcomeSuggestion } from './suggest-outcome';

/** Each verified Photos opening has its own identity, even at the same length.
 * A fresh verification lets Find tries retry a previous timing mismatch. */
export type VerifiedOpening = { durationMs: number };

export type Reading = {
  sourceRevision?: number;
  listedMs: number;
  verifiedOpening?: VerifiedOpening;
  playbackMs?: number;
  state: 'checked' | 'skipped' | 'interrupted' | 'cooling';
  issue?: ScanIssue;
  /** A pause during a retry tells us nothing new about a previously skipped file. */
  awaitingRead: boolean;
  bystander: boolean;
  hint?: Ending;
  opening?: VideoTrim;
  /** They took the suggested trim, or undid it. Missing until they answer. */
  isTrimUsed?: boolean;
};
export type Readings = ReadonlyMap<string, Reading>;
export type Outcomes = ReadonlyMap<string, OutcomeSuggestion>;
/** The labelled videos that a check was asked to read as well, to trim them, each with the version it had then. */
export type Requested = ReadonlyMap<string, number | undefined>;

/** A check could read this video now. */
export function scannable(clip: ReviewClip) {
  return (
    !clip.missing &&
    (!clip.link || (clip.link === 'here' && !!clip.sourceRevision && !!attemptStorage?.reviewOpenEnding))
  );
}

/** The cut this reading suggests, if it has one. */
export const suggestedTrim = ({ hint, opening }: Pick<Reading, 'hint' | 'opening'>) => hint?.trim ?? opening;

/** An answer is for the cut the climber saw. A new suggestion waits for its own tap. */
export function answeredTrims(
  before: Readings,
  offered: ReadonlyMap<string, VideoTrim>,
  answer: (before: boolean | undefined) => boolean | undefined,
) {
  const readings = new Map(before);
  const changed = new Map<boolean | undefined, string[]>();
  for (const [id, trim] of offered) {
    const reading = readings.get(id);
    const isTrimUsed = answer(reading?.isTrimUsed);
    if (reading && suggestedTrim(reading) === trim && isTrimUsed !== reading.isTrimUsed) {
      readings.set(id, { ...reading, isTrimUsed });
      changed.set(isTrimUsed, [...(changed.get(isTrimUsed) ?? []), id]);
    }
  }
  return { readings, changed };
}

/** A reading made since the lookup began is newer than the stored one. */
export function withStoredReadings(before: Readings, stored: Readings): Readings {
  const readings = new Map(before);
  for (const [id, reading] of stored) {
    const known = readings.get(id);
    if (!known || known.sourceRevision !== reading.sourceRevision) {
      readings.set(id, reading);
    }
  }
  return readings;
}

// An edit in Photos can keep the same inbox ID. Only show results for the version we saw.
export function currentReadings(clips: readonly ReviewClip[], readings: Readings) {
  const hints = new Map<string, Ending>();
  const openings = new Map<string, VideoTrim>();
  const playbackLengths = new Map<string, number>();
  // The split editor needs the exact opening even when the difference is just rounding.
  const verifiedOpenings = new Map<string, VerifiedOpening>();
  const visited = new Set<string>();
  const skipped = new Map<string, ScanIssue>();
  const awaitingRead = new Set<string>();
  const interrupted = new Map<string, 'interrupted' | 'cooling'>();
  const bystanders = new Set<string>();
  for (const clip of clips) {
    const reading = readings.get(clip.id);
    if (!reading || !scannable(clip) || reading.sourceRevision !== clip.sourceRevision) {
      continue;
    }
    if (reading.bystander) {
      bystanders.add(clip.id);
    }
    // A refreshed length can invalidate both the replay and the selected cut.
    // Retain the need for confirmation on retry, without carrying over timings.
    if (reading.listedMs !== clip.durationMs) {
      if (reading.bystander || reading.hint?.priority === 'possible' || needsAttemptConfirmation(reading.hint)) {
        hints.set(clip.id, { priority: 'check', needsConfirmation: true });
      }
      awaitingRead.add(clip.id);
      skipped.set(clip.id, 'duration');
      continue;
    }
    if (reading.hint) {
      hints.set(clip.id, reading.hint);
    }
    if (reading.awaitingRead) {
      awaitingRead.add(clip.id);
    }
    if (reading.opening) {
      openings.set(clip.id, reading.opening);
    }
    if (clip.link && reading.verifiedOpening) {
      verifiedOpenings.set(clip.id, reading.verifiedOpening);
    }
    if (reading.playbackMs !== undefined) {
      playbackLengths.set(clip.id, reading.playbackMs);
    }
    if (reading.state === 'checked') {
      visited.add(clip.id);
    } else if (reading.state === 'skipped') {
      skipped.set(clip.id, reading.issue ?? 'unknown');
    } else {
      interrupted.set(clip.id, reading.state);
    }
  }
  return {
    hints,
    openings,
    verifiedOpenings,
    playbackLengths,
    visited,
    skipped,
    interrupted,
    bystanders,
    awaitingRead,
  };
}

type Checked = ReturnType<typeof currentReadings>;

function reconcile(checked: Checked, unanswered: readonly ReviewClip[], outcomes: Outcomes | undefined) {
  // A read failure cannot confirm a logbook guess. Keep this temporary guard
  // separate from real observations so a successful retry can replace it.
  const hintsForSave = new Map(checked.hints);
  for (const id of checked.awaitingRead) {
    if (!hintsForSave.has(id)) {
      hintsForSave.set(id, { priority: 'check', needsConfirmation: true });
    }
  }
  // A pause before the first score leaves the logged send unverified.
  // Keep any earlier replay and let a completed retry replace this reminder.
  for (const id of checked.interrupted.keys()) {
    const proposal = outcomes?.get(id);
    if (!hintsForSave.has(id) && proposal?.source === 'log' && proposal.outcome === 'send') {
      hintsForSave.set(id, { priority: 'check' });
    }
  }
  const reconciled = reconcileEndings(unanswered, outcomes, { hints: hintsForSave, visited: checked.visited });
  // Keep the manual confirmation requirement without offering to replay a skipped video.
  for (const id of checked.skipped.keys()) {
    reconciled.hints.delete(id);
    // The recording could still be a different take of the same climb.
    // Keep the question beside Send and at Post until a verified retry.
    const proposed = reconciled.defaults.get(id);
    if (proposed?.source === 'log' && proposed.outcome === 'send') {
      reconciled.defaults.set(id, { ...proposed, isDisputed: true });
    }
  }
  return reconciled;
}

type ScanInputs = {
  clips: readonly ReviewClip[];
  readings: Readings;
  outcomes?: Outcomes;
  isRunning: boolean;
  requested?: Requested;
};

/** Everything the readings say about these videos: what to show beside each, and which are still to be checked. */
export function viewScan({ clips, readings, outcomes, isRunning, requested }: ScanInputs) {
  const checked = currentReadings(clips, readings);
  const readable = clips.filter(scannable);
  const unanswered = readable.filter((clip) => clip.outcome === null);
  const { hints, defaults } = reconcile(checked, unanswered, outcomes);
  // Asking for trims includes manual labels. Remember just those sources through
  // a retry if the scan reopens a logged attempt. An answer during a plain
  // check still cancels work on that clip until the next explicit trim request.
  const hasOpen = clips.some((clip) => !clip.missing && !reviewOutcome(clip, defaults.get(clip.id)));
  const targets =
    !isRunning && !hasOpen
      ? readable
      : readable.filter(
          ({ id, sourceRevision, outcome }) => !outcome || (requested?.has(id) && requested.get(id) === sourceRevision),
        );
  const remaining = targets.filter(({ id }) => !checked.visited.has(id));
  // A video the logbook already labelled is not the first question.
  const isOpen = ({ id }: ReviewClip) => defaults.get(id)?.source !== 'log';
  const likely = unanswered.filter((clip) => isOpen(clip) && hints.get(clip.id)?.priority === 'possible');
  const unsure = unanswered.filter(({ id }) => hints.get(id)?.priority === 'check');
  return {
    checked,
    hints,
    defaults,
    targets,
    remaining,
    likely,
    uncertain: unsure.find(isOpen) ?? unsure.at(0),
    done: targets.length - remaining.length,
  };
}
export type ScanView = ReturnType<typeof viewScan>;

/**
 * The same about the videos of an import, in the order they are read. Without those that the climber answered. Nobody
 * tapped for this check, so a video that could not be read isn't tried again by itself.
 */
export function viewImportScan(
  known: Pick<ScanInputs, 'clips' | 'readings' | 'outcomes'>,
  last: ReadonlySet<string>,
): ScanView {
  const view = viewScan({ ...known, isRunning: true });
  const left = view.remaining.filter(({ id }) => !view.checked.skipped.has(id));
  const remaining = [...left.filter(({ id }) => !last.has(id)), ...left.filter(({ id }) => last.has(id))];
  return { ...view, remaining, done: view.targets.length - remaining.length };
}

/** A pause while this video was read, or before it was. No new evidence about this version: keep the verified replay
 * and any earlier bystander warning through another tap while still hot, or after the app left mid-read and could not
 * read it again. */
export function pausedReading(clip: ReviewClip, state: 'interrupted' | 'cooling', checked: Checked): Reading {
  return {
    sourceRevision: clip.sourceRevision,
    listedMs: clip.durationMs,
    state,
    awaitingRead: checked.awaitingRead.has(clip.id),
    bystander: checked.bystanders.has(clip.id),
    playbackMs: checked.playbackLengths.get(clip.id),
    verifiedOpening: checked.verifiedOpenings.get(clip.id),
    hint: checked.hints.get(clip.id),
  };
}

/**
 * Check more can try a video that has arrived in Photos since the import. Keep the same warnings as a paused
 * check. Another local miss records a fresh skip, so only another tap can try it again.
 */
export function retryCloudReadings(
  readings: Readings,
  { targets, checked }: ScanView,
  wanted: ReadonlySet<string>,
  filed?: ReadonlySet<string>,
) {
  let next: Map<string, Reading> | undefined;
  for (const clip of targets) {
    if (wanted.has(clip.id) && !filed?.has(clip.id) && checked.skipped.get(clip.id) === 'cloud') {
      next ??= new Map(readings);
      next.set(clip.id, pausedReading(clip, 'interrupted', checked));
    }
  }
  return next;
}

/** What a finished read says, next to what an earlier read of the same video said (`checked`). */
export function settledReading(
  clip: ReviewClip,
  reading: FileReading | Skipped | undefined,
  checked: Checked,
): Reading {
  // A second person seen before an interruption still rules out automatic
  // answers and trims. Only an explicitly checked interval can add a loop.
  const previous = checked.hints.get(clip.id);
  const raw = reading?.raw;
  const bystander =
    checked.bystanders.has(clip.id) ||
    raw?.reviewOnlyCrowded === 1 ||
    raw?.reviewOnlyInterrupted === 1 ||
    raw?.reviewOnlyStartMs !== undefined;
  let state: Reading['state'] = reading?.verified ? 'checked' : 'skipped';
  if (raw?.unavailable === 1) {
    state = raw.cooling === 1 ? 'cooling' : 'interrupted';
  }
  let hint = reading?.raw && reviewEnding(reading.raw, reading.durationMs, reading.openedMs);
  if (checked.bystanders.has(clip.id) && raw?.reviewOnlyStartMs === undefined) {
    hint = previous;
  }
  if (!reading?.verified) {
    // A failed check must never restore a logged attempt after a bystander warning.
    // Keep the warning alone. The current video may have different timings.
    hint = previous || hint ? { priority: 'check', needsConfirmation: true } : null;
  } else if (raw?.unavailable === 1 && hint?.priority !== 'check') {
    hint = previous;
  } else if (previous?.needsConfirmation && !hint?.needsConfirmation) {
    // The same video still needs a tap. Only reuse timings verified on this retry.
    hint = hint?.loop
      ? { ...hint, priority: hint.priority === 'possible' ? 'possible' : 'check', needsConfirmation: true }
      : { priority: 'check', needsConfirmation: true };
  }
  const opening =
    reading?.raw && state === 'checked' && !bystander
      ? openingTrim(reading.raw, reading.durationMs, reading.openedMs)
      : undefined;
  const openedMs = reading?.verified ? reading.openedMs : reading?.playbackMs;
  return {
    sourceRevision: clip.sourceRevision,
    listedMs: clip.durationMs,
    verifiedOpening: openedMs === undefined ? checked.verifiedOpenings.get(clip.id) : { durationMs: openedMs },
    playbackMs: reading?.playbackMs ?? (reading?.verified ? undefined : checked.playbackLengths.get(clip.id)),
    state,
    issue: reading?.issue,
    awaitingRead: !reading?.verified || (state !== 'checked' && checked.awaitingRead.has(clip.id)),
    bystander,
    hint: hint ?? undefined,
    opening,
  };
}
