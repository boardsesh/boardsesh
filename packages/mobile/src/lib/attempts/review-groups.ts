import { SHORTEST_MS, type VideoTrim } from '@boardsesh/video-edit';
import type { EndingReading } from '../../../modules/attempt-storage/src';
import type { ReviewCandidate, ReviewMatch } from './match-clips';
import { withinFrame } from './match-links';
import type { ReviewClip, ReviewSave } from './review';
import { belongsTo, type ReviewSession } from './review-session';
import type { OutcomeSuggestion } from './suggest-outcome';
import type { Attempt, AttemptProject } from './types';

/** What the finish check or the model adds beside a label. It is never the answer. */
export type OutcomeHint = 'send' | 'check';
/** One video as the list shows it: what the climber chose, else what the logbook suggests. */
export type ReadClip = {
  clip: ReviewClip;
  /** Verified normal-speed playback. The untouched listing on clip is still used for matching. */
  playbackMs?: number;
  project: AttemptProject | null;
  outcome: Attempt['outcome'] | null;
  hint: OutcomeHint | null;
  /** Why this climb. `lit`: it was only on the wall, which never says who climbed it. */
  evidence: 'chosen' | 'log' | 'lit' | null;
  /** One Save takes it. */
  isReady: boolean;
};
export type ReviewGroup = {
  key: string;
  project: AttemptProject | null;
  evidence: ReadClip['evidence'];
  loggedAt: number | null;
  litAt: number | null;
  /** Null for videos without a recording time. */
  day: string | null;
  clips: ReadClip[];
};

const sameMoment = 5 * 60_000;

/** Several tries end up in one pile. Two logs of the same climb stay apart. */
export const projectKey = ({ boardName, layoutId, climbUuid, angle, isMirror, tickUuid }: AttemptProject) =>
  JSON.stringify([boardName, layoutId, climbUuid, angle, isMirror, tickUuid]);

/** Nothing once the climber answered. A log can identify the climb and still leave the take in doubt. */
function hintFor(
  { missing, outcome }: ReviewClip,
  suggestion: OutcomeSuggestion | undefined,
  scanned: EndingPriority | undefined,
): OutcomeHint | null {
  if (missing || outcome) {
    return null;
  }
  if (suggestion?.source === 'log') {
    const unverifiedTake = suggestion.hasOtherTake && scanned !== 'possible';
    return suggestion.isDisputed || scanned === 'check' || unverifiedTake ? 'check' : null;
  }
  if (suggestion) {
    return suggestion.outcome === 'send' ? 'send' : null;
  }
  if (scanned === 'possible') {
    return 'send';
  }
  return scanned === 'check' ? 'check' : null;
}

/** The scan and the list must agree on which videos still need a label. */
export function reviewOutcome(clip: ReviewClip, suggestion: OutcomeSuggestion | undefined) {
  // One logbook tick cannot answer for everyone in a shared recording.
  return clip.outcome ?? (!clip.needsConfirmation && suggestion?.source === 'log' ? suggestion.outcome : null);
}

export function readClips(
  clips: readonly ReviewClip[],
  matches: ReadonlyMap<string, ReviewMatch>,
  outcomes: ReadonlyMap<string, OutcomeSuggestion>,
  endings?: ReadonlyMap<string, { priority: EndingPriority }>,
  playbackLengths?: ReadonlyMap<string, number>,
): ReadClip[] {
  return clips.map((clip) => {
    const suggested = matches.get(clip.id)?.suggested;
    const project = clip.project ?? suggested?.project ?? null;
    const suggestion = clip.needsConfirmation ? undefined : outcomes.get(clip.id);
    const outcome = reviewOutcome(clip, suggestion);
    let evidence: ReadClip['evidence'] = null;
    if (clip.project) {
      evidence = 'chosen';
    } else if (suggested) {
      evidence = suggested.tickAt === null ? 'lit' : 'log';
    }
    return {
      clip,
      playbackMs: playbackLengths?.get(clip.id),
      project,
      outcome,
      hint: hintFor(clip, suggestion, endings?.get(clip.id)?.priority),
      evidence,
      isReady: !clip.missing && !!project && !!outcome && evidence !== 'lit',
    };
  });
}

/** Exactly what was on screen, for the save to file. */
export function acceptedReadings(
  readings: readonly ReadClip[],
  trims?: ReadonlyMap<string, VideoTrim>,
): ReadonlyMap<string, ReviewSave> {
  const accepted = new Map<string, ReviewSave>();
  for (const { clip, playbackMs, project, outcome, hint, isReady } of readings) {
    if (isReady) {
      const trim = trims?.get(clip.id);
      const save: ReviewSave = { project, outcome };
      // A logged send can be right about the climb and wrong about which take to share.
      if (outcome === 'send' && hint === 'check') {
        save.checkFinishBeforePost = true;
      }
      if (trim) {
        save.trim = trim;
      }
      if (playbackMs !== undefined) {
        save.playbackMs = playbackMs;
      }
      if (clip.link && (trim || playbackMs !== undefined)) {
        save.trimRevision = clip.sourceRevision;
      }
      accepted.set(clip.id, save);
    }
  }
  return accepted;
}

const dayOf = ({ filmedMs }: ReviewClip) => (filmedMs === null ? null : new Date(filmedMs).toDateString());

/**
 * Piles of videos per climb, the latest day first and each day in the order it was climbed. Videos
 * without a climb share a pile when they were filmed within five minutes of each other, because one
 * climb usually explains them all. The session the climber came from goes before everything else.
 */
export function groupReadings(
  readings: readonly ReadClip[],
  matches: ReadonlyMap<string, ReviewMatch>,
  loggedAt: (tickUuid: string) => number | undefined,
  session?: ReviewSession,
): ReviewGroup[] {
  const groups: ReviewGroup[] = [];
  const byClimb = new Map<string, ReviewGroup>();
  let open: { group: ReviewGroup; until: number } | null = null;
  for (const reading of readings) {
    const { clip, project, evidence } = reading;
    const day = dayOf(clip);
    if (project) {
      open = null;
      // One log is one pile, also when the session ran past midnight.
      const key = (project.tickUuid ? '' : day) + projectKey(project);
      const known = byClimb.get(key);
      if (known) {
        known.clips.push(reading);
        continue;
      }
      const suggested: ReviewCandidate | null | undefined = matches.get(clip.id)?.suggested;
      const group: ReviewGroup = {
        key,
        project,
        evidence,
        loggedAt: (project.tickUuid && loggedAt(project.tickUuid)) || null,
        litAt: evidence === 'chosen' ? null : (suggested?.wallAt ?? null),
        day,
        clips: [reading],
      };
      byClimb.set(key, group);
      groups.push(group);
      continue;
    }
    const until = clip.filmedMs === null ? null : clip.filmedMs + clip.durationMs;
    if (open && until !== null && clip.filmedMs! - open.until <= sameMoment) {
      open.group.clips.push(reading);
      open.until = Math.max(open.until, until);
      continue;
    }
    const group: ReviewGroup = {
      // The first video names the pile, so it keeps its place when another one lands behind it.
      key: clip.id,
      project: null,
      evidence: null,
      loggedAt: null,
      litAt: null,
      day,
      clips: [reading],
    };
    groups.push(group);
    open = until === null ? null : { group, until };
  }
  const days = new Map<string | null, ReviewGroup[]>();
  for (const group of groups) {
    days.set(group.day, [...(days.get(group.day) ?? []), group]);
  }
  const undated = days.get(null) ?? [];
  days.delete(null);
  const all = [...[...days.values()].reverse().flat(), ...undated];
  if (!session) {
    return all;
  }
  const isOwn = ({ project, clips }: ReviewGroup) =>
    project?.sessionId ? project.sessionId === session.id : belongsTo(session, clips[0].clip);
  return [...all.filter(isOwn), ...all.filter((group) => !isOwn(group))];
}

export type EndingPriority = 'possible' | 'check' | 'replay';

export type Ending =
  | {
      loop: readonly [number, number];
      priority: EndingPriority;
      needsConfirmation?: true;
      confirmLoggedAttempt?: true;
      checkLoggedSend?: true;
      trim?: VideoTrim;
    }
  | { priority: 'check'; loop?: undefined; needsConfirmation?: true; trim?: undefined };

const replayMs = 5_000;

function validMatchReview({ anchorMs, rank, matchReview }: EndingReading) {
  if (!Number.isSafeInteger(anchorMs)) {
    return false;
  }
  // A few steady poses can justify a question even without enough data to score.
  if (rank === undefined) {
    return matchReview === 0;
  }
  return Number.isFinite(rank) && rank >= 0 && rank < 0.5 && (matchReview === 0 || matchReview === 1);
}

/** This edit can exist without a finish. It must never create a replay or affect a logbook match. */
export function openingTrim(reading: EndingReading, durationMs: number, openedMs = durationMs): VideoTrim | undefined {
  const { setupStartMs: startMs, setupDurationMs, anchorMs, rank } = reading;
  if (
    startMs === undefined ||
    setupDurationMs === undefined ||
    !Number.isSafeInteger(startMs) ||
    !Number.isSafeInteger(setupDurationMs) ||
    !Number.isSafeInteger(durationMs) ||
    // Swift measured the opened movie. Playback stops at the shorter of its length and the Photos listing.
    !Number.isSafeInteger(openedMs) ||
    durationMs > openedMs ||
    !withinFrame(durationMs, openedMs) ||
    Math.abs(openedMs - setupDurationMs) > 1 ||
    startMs < 1_000 ||
    // Motion was in the prefix before the final 19s. Swift retained two more seconds.
    startMs > Math.min(durationMs, setupDurationMs) - 21_000 ||
    Object.keys(reading).some(
      (key) => !['setupStartMs', 'setupDurationMs', 'anchorMs', 'rank', 'matchReview'].includes(key),
    ) ||
    ('matchReview' in reading && !validMatchReview(reading)) ||
    (anchorMs !== undefined &&
      (!Number.isSafeInteger(anchorMs) || anchorMs < setupDurationMs - 19_001 || anchorMs >= durationMs)) ||
    (rank !== undefined && (anchorMs === undefined || !Number.isFinite(rank) || rank < 0 || rank >= 0.5))
  ) {
    return undefined;
  }
  return { startMs, endMs: durationMs };
}

function releaseLoop(anchorMs: number, durationMs: number) {
  const start = Math.max(0, Math.min(anchorMs - 3500, durationMs - replayMs));
  return [start / 1000, Math.min(durationMs, start + replayMs) / 1000] as const;
}

function boundedTrim(
  { trimStartMs: startMs, trimEndMs }: EndingReading,
  anchorMs: number,
  durationMs: number,
): VideoTrim | undefined {
  if (
    !Number.isSafeInteger(durationMs) ||
    startMs === undefined ||
    !Number.isSafeInteger(startMs) ||
    startMs < 0 ||
    trimEndMs === undefined ||
    !Number.isSafeInteger(trimEndMs) ||
    trimEndMs > durationMs + 1 ||
    !Number.isSafeInteger(anchorMs)
  ) {
    return undefined;
  }
  // Photos and the decoder can round the same end time a millisecond apart.
  const endMs = Math.min(trimEndMs, durationMs);
  const keptMs = endMs - startMs;
  if (startMs >= anchorMs || anchorMs >= endMs || keptMs < SHORTEST_MS || durationMs - keptMs < 999) {
    return undefined;
  }
  return { startMs, endMs };
}

function validEarlierFinish(trim: VideoTrim, releaseMs: number, durationMs: number) {
  // Native searches up to 2.5s into the final 19s. Allow for Photos and
  // Swift rounding the duration and release to separate milliseconds.
  const latestMs = durationMs - 19_000 + 2_500 + 2;
  // When cutting setup, Swift keeps two seconds before the pull-on.
  const beforeMs = trim.startMs === 0 ? 2_500 : 4_500;
  // The end rounds down, so two seconds of padding can read as 1,999ms.
  const afterMs = trim.endMs - releaseMs;
  return (
    durationMs > 19_000 &&
    releaseMs <= latestMs &&
    releaseMs - trim.startMs >= beforeMs &&
    afterMs >= 1_999 &&
    afterMs <= 3_250
  );
}

export function reviewEnding(reading: EndingReading, durationMs: number, openedMs = durationMs): Ending | null {
  const manual = { priority: 'check', needsConfirmation: true } as const;
  if ('reviewOnlyCrowded' in reading || 'reviewOnlyInterrupted' in reading) {
    return manual;
  }
  if ('reviewOnlyStartMs' in reading) {
    // Native checked exactly this interval. Moving the start could bring the
    // ambiguous frame back into view. An interruption still needs a tap.
    const startMs = reading.reviewOnlyStartMs;
    if (
      Object.keys(reading).length !== 1 ||
      !Number.isSafeInteger(durationMs) ||
      startMs === undefined ||
      !Number.isSafeInteger(startMs) ||
      startMs < 0 ||
      durationMs - startMs < replayMs - 1
    ) {
      return manual;
    }
    return { ...manual, loop: [startMs / 1000, Math.min(durationMs, startMs + replayMs) / 1000] };
  }
  const { anchorMs, rank, mirrorSupport, trimReleaseMs } = reading;
  if (
    'trimReleaseMs' in reading ||
    'earlierSupport' in reading ||
    (anchorMs === undefined && ('trimStartMs' in reading || 'trimEndMs' in reading))
  ) {
    // Only the earlier release, both bounds and an optional priority flag
    // belong together. A mixed result cannot authorise a logbook default.
    const supported = 'earlierSupport' in reading;
    if (
      trimReleaseMs === undefined ||
      Object.keys(reading).length !== (supported ? 4 : 3) ||
      (supported && reading.earlierSupport !== 1)
    ) {
      return manual;
    }
    const trim = boundedTrim(reading, trimReleaseMs, durationMs);
    if (!trim || (supported && !validEarlierFinish(trim, trimReleaseMs, durationMs))) {
      return manual;
    }
    const loop = releaseLoop(trimReleaseMs, durationMs);
    return supported ? { priority: 'possible', needsConfirmation: true, loop, trim } : { ...manual, loop, trim };
  }
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0 ||
    anchorMs === undefined ||
    !Number.isFinite(anchorMs) ||
    anchorMs < 0 ||
    anchorMs >= durationMs
  ) {
    return 'matchReview' in reading || 'framedSupport' in reading ? manual : null;
  }
  const ranked = rank !== undefined && Number.isFinite(rank) && rank >= 0 && rank <= 1;
  const score = ranked ? rank : 0;
  const loop = releaseLoop(anchorMs, durationMs);
  const ordinary = !('setupStartMs' in reading || 'setupDurationMs' in reading);
  const trim =
    ranked && ordinary && reading.unavailable === undefined ? boundedTrim(reading, anchorMs, durationMs) : undefined;
  if ('framedSupport' in reading) {
    // The two trim boundaries can be present even if Photos lists a slightly shorter
    // duration. In that case keep the safe replay and let boundedTrim omit the cut.
    const hasBounds = 'trimStartMs' in reading && 'trimEndMs' in reading;
    if (
      reading.framedSupport !== 1 ||
      !Number.isSafeInteger(anchorMs) ||
      score < 0.5 ||
      score >= 0.8 ||
      Object.keys(reading).length !== (hasBounds ? 5 : 3)
    ) {
      return manual;
    }
    return { loop, trim, priority: 'possible', needsConfirmation: true, checkLoggedSend: true };
  }
  if ('matchReview' in reading) {
    if (
      !validMatchReview(reading) ||
      'mirrorSupport' in reading ||
      (!ordinary && !openingTrim(reading, durationMs, openedMs))
    ) {
      return manual;
    }
    return reading.matchReview === 1 && reading.unavailable === undefined && reading.cooling === undefined
      ? { loop, trim, priority: 'possible', needsConfirmation: true }
      : { ...manual, loop, trim };
  }
  if (score >= 0.5 && score < 0.8) {
    // An uncertain finish needs a choice even if the logbook suggests an attempt.
    // A second view can change the review order, never the answer.
    return mirrorSupport === 1
      ? { loop, trim, priority: 'possible', needsConfirmation: true }
      : { ...manual, loop, trim };
  }
  // Some sends fall just below the second-view threshold. Keep the usual
  // replay order, but ask before accepting a nearby logbook attempt.
  if (score >= 0.3 && score < 0.5) {
    return { loop, trim, priority: 'replay', confirmLoggedAttempt: true };
  }
  return { loop, trim, priority: score >= 0.8 ? 'possible' : 'replay' };
}

/** Keep the same manual decision when a refreshed Photos length invalidates the replay. */
export function needsAttemptConfirmation(hint?: Ending) {
  return hint?.needsConfirmation === true || (hint?.priority === 'replay' && hint.confirmLoggedAttempt === true);
}

/** A scan can point at a finish. It can never supply a result or take a logged send back. */
export function reconcileEndings(
  pending: readonly Pick<ReviewClip, 'id'>[],
  outcomes: ReadonlyMap<string, OutcomeSuggestion> | undefined,
  checked?: { visited: ReadonlySet<string>; hints: ReadonlyMap<string, Ending> },
) {
  const hints = new Map<string, Ending>();
  const defaults = new Map(outcomes);
  if (checked) {
    for (const { id } of pending) {
      const hint = checked.hints.get(id);
      // An uncertain first view already counts during an interruption.
      if (!checked.visited.has(id) && !hint) {
        continue;
      }
      const proposal = outcomes?.get(id);
      const logged = proposal?.source === 'log' ? proposal.outcome : null;
      const likelySend = hint?.priority === 'possible';
      const confirmAttempt = needsAttemptConfirmation(hint);
      if (logged === 'try' && (likelySend || confirmAttempt)) {
        // Save must not file what may be a send as an attempt, so the climber decides (#9360).
        // Without this line a logged attempt keeps its label too, beside the same hint.
        defaults.delete(id);
      }
      // One tick can cover several takes. Offer the stronger earlier replay
      // first, keeping the suggested Send on the later one until a tap.
      const later = proposal?.laterSendId;
      if (
        likelySend &&
        later &&
        checked.visited.has(id) &&
        checked.visited.has(later) &&
        checked.hints.get(later)?.priority !== 'possible'
      ) {
        hints.set(id, hint);
      } else if (hint?.priority === 'check') {
        // Preserve the replay and any suggested trim while the result is open.
        hints.set(id, hint);
      } else if (logged === 'send' && hint?.priority === 'possible' && hint.checkLoggedSend) {
        // Framing can reorder review, but it cannot clear the reminder before sharing.
        hints.set(id, { ...hint, priority: 'check' });
      } else if (logged === 'try' && hint && confirmAttempt) {
        // Keep the replay and the cut when the log disagrees.
        hints.set(id, { ...hint, priority: 'check', needsConfirmation: true });
      } else if (logged && (logged === 'send') !== likelySend) {
        // Without a reliable release time the player opens the original.
        hints.set(id, { priority: 'check', loop: hint?.loop });
      } else if (hint) {
        hints.set(id, hint);
      }
    }
  }
  return { hints, defaults };
}

/** What one tap on the label gives. Usually an attempt, and a send where that is more likely. */
export function tappedOutcome({ clip, outcome, hint }: ReadClip, { project, clips }: ReviewGroup): Attempt['outcome'] {
  if (outcome) {
    return outcome === 'try' ? 'send' : 'try';
  }
  // The last video of a climb is where a send would be, unless the pile has one.
  const isLast = clips.at(-1)?.clip.id === clip.id;
  const mayBeSend = !!project && isLast && !clips.some((other) => other.outcome === 'send');
  return hint === 'send' || mayBeSend ? 'send' : 'try';
}

/** Try likely sends first, wrapping around once without bringing back skipped videos. */
export function nextReviewClip(
  ordered: readonly ReadClip[],
  id: string,
  skipped: ReadonlySet<string>,
  hints?: ReadonlyMap<string, { priority: EndingPriority }>,
) {
  const here = ordered.findIndex(({ clip }) => clip.id === id);
  const rest = [...ordered.slice(here + 1), ...ordered.slice(0, here)].filter(
    ({ clip }) => !clip.missing && !skipped.has(clip.id),
  );
  return (
    rest.find(({ clip, outcome }) => !outcome && hints?.get(clip.id)?.priority === 'possible') ??
    rest.find(({ clip }) => !clip.outcome && hints?.get(clip.id)?.priority === 'check') ??
    rest.find(({ isReady }) => !isReady)
  );
}
