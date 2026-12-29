import type { VideoTrim } from '@boardsesh/video-edit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import { readEnding, type ScanIssue } from './read-ending';
import type { ReviewClip } from './review';
import { mayScan, readOnOneDevice, stopWhenAway } from './scan-away';
import { scanRun } from './scan-run';
import {
  needsAttemptConfirmation,
  openingTrim,
  reconcileEndings,
  reviewEnding,
  reviewOutcome,
  type Ending,
} from './review-groups';
import type { OutcomeSuggestion } from './suggest-outcome';
import type { Archive } from './use-archive';

export { reviewEnding, type Ending } from './review-groups';

/** Each verified Photos opening has its own identity, even at the same length.
 * A fresh verification lets Find tries retry a previous timing mismatch. */
export type VerifiedOpening = { durationMs: number };

type Reading = {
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
};
type Results = { owner: Archive; readings: ReadonlyMap<string, Reading> };
type TrimRequests = { owner: Archive; sources: ReadonlyMap<string, number | undefined> };
type ActiveScan = { controller: AbortController; pause?: (state: 'interrupted' | 'cooling') => void };

function scannable(clip: ReviewClip) {
  return (
    !clip.missing &&
    (!clip.link || (clip.link === 'here' && !!clip.sourceRevision && !!attemptStorage?.reviewOpenEnding))
  );
}

// An edit in Photos can keep the same inbox ID. Only show results for the version we saw.
function currentReadings(clips: readonly ReviewClip[], results?: Results) {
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
    const reading = results?.readings.get(clip.id);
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

/** Accept exactly the completed suggestions on screen. Answering a clip removes its
 * outcome hint but must not drop its trim. A later import or retry needs a new tap. */
function useSuggestedTrims(clips: readonly ReviewClip[], checked: ReturnType<typeof currentReadings>) {
  // Each validated reading owns a fresh trim object. Declining it should survive
  // a later batch action, but never transfer to another reading or archive.
  const [choices, setChoices] = useState<ReadonlyMap<VideoTrim, boolean>>(() => new Map());
  return useMemo(() => {
    const offered = new Map<string, VideoTrim>();
    const selected = new Map<string, VideoTrim>();
    const remaining: VideoTrim[] = [];
    for (const { id, missing } of clips) {
      const trim = checked.hints.get(id)?.trim ?? checked.openings.get(id);
      if (trim && !missing && checked.visited.has(id)) {
        offered.set(id, trim);
        if (choices.get(trim)) {
          selected.set(id, trim);
        } else if (!choices.has(trim)) {
          remaining.push(trim);
        }
      }
    }
    if (!offered.size) {
      return undefined;
    }
    return {
      offered,
      remaining: remaining.length,
      selected,
      choose: (id: string, use: boolean) => {
        const trim = offered.get(id);
        if (trim) {
          setChoices((before) => new Map(before).set(trim, use));
        }
      },
      apply: () =>
        setChoices((before) => {
          const next = new Map(before);
          for (const trim of remaining) {
            if (!before.has(trim)) {
              next.set(trim, true);
            }
          }
          return next;
        }),
      clear: () =>
        setChoices((before) => {
          const next = new Map(before);
          for (const trim of selected.values()) {
            if (before.get(trim)) {
              next.delete(trim);
            }
          }
          return next;
        }),
    };
  }, [checked, clips, choices]);
}

/** This build can look at how a video ends. */
export const canCheckEndings = () =>
  !!(attemptStorage?.reserveEnding && attemptStorage.cancelEnding && attemptStorage.reviewEnding);

/** Ephemeral hints. No file paths, automatic answers, logbook writes or posting. */
export function useEndingScan(
  archive: Archive,
  clips: readonly ReviewClip[],
  enabled: boolean,
  outcomes?: ReadonlyMap<string, OutcomeSuggestion>,
  isLocked?: () => boolean,
) {
  const [results, setResults] = useState<Results>();
  const [running, setRunning] = useState(false);
  const [trimRequests, setTrimRequests] = useState<TrimRequests>();
  const request = useRef<ActiveScan | null>(null);
  /** The run as the rest of the app knows it (`scan-run.ts`), and whether it went through every video. */
  const run = useRef<{ token: symbol; wentThrough: boolean } | null>(null);
  const cancel = useCallback(() => {
    request.current?.controller.abort();
    request.current = null;
    setRunning(false);
  }, []);
  const stop = useCallback(() => {
    // Save becomes available now, even if Photos or Vision takes longer to stop.
    request.current?.pause?.('interrupted');
    cancel();
  }, [cancel]);

  const available = canCheckEndings();
  useEffect(() => {
    // A different archive owns a different review. Discard the old request on
    // replacement or dismissal without publishing a result into the new one.
    setRunning(false);
    return () => {
      request.current?.controller.abort();
      request.current = null;
    };
  }, [archive]);
  useEffect(() => {
    if (!enabled || !available) {
      // Previewing a clip or choosing a climb pauses this same review.
      stop();
      return;
    }
    return stopWhenAway(stop);
  }, [enabled, available, stop]);

  const owned = results?.owner === archive && archive.current() ? results : undefined;
  const checked = useMemo(() => currentReadings(clips, owned), [clips, owned]);
  const trims = useSuggestedTrims(clips, checked);
  const readable = useMemo(() => clips.filter(scannable), [clips]);
  const unanswered = useMemo(() => readable.filter((clip) => clip.outcome === null), [readable]);
  const { hints, defaults } = useMemo(() => {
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
  }, [unanswered, checked, outcomes]);
  // Suggest trims includes manual labels. Remember just those sources through
  // a retry if the scan reopens a logged attempt. An answer during Find the
  // sends still cancels work on that clip until the next explicit trim request.
  const hasOpen = clips.some((clip) => !clip.missing && !reviewOutcome(clip, defaults.get(clip.id)));
  const targets = useMemo(() => {
    if (!running && !hasOpen) {
      return readable;
    }
    const requested = trimRequests?.owner === archive ? trimRequests.sources : undefined;
    return readable.filter(
      ({ id, sourceRevision, outcome }) => !outcome || (requested?.has(id) && requested.get(id) === sourceRevision),
    );
  }, [running, hasOpen, readable, trimRequests, archive]);
  const remaining = useMemo(() => targets.filter(({ id }) => !checked.visited.has(id)), [targets, checked]);
  const waiting = useRef(new Map<string, number | undefined>());
  useEffect(() => {
    waiting.current = new Map(remaining.map(({ id, sourceRevision }) => [id, sourceRevision]));
    if (!remaining.length) {
      cancel();
    }
  }, [remaining, cancel]);
  // A video the logbook already labelled is not the first question.
  const isOpen = ({ id }: ReviewClip) => defaults.get(id)?.source !== 'log';
  const likely = unanswered.filter((clip) => isOpen(clip) && hints.get(clip.id)?.priority === 'possible');
  const unsure = unanswered.filter(({ id }) => hints.get(id)?.priority === 'check');
  const uncertain = unsure.find(isOpen) ?? unsure.at(0);
  // Numbers only, for the system's card and the message at the end (`keep-scan-running.ts`).
  const done = targets.length - remaining.length;
  useEffect(() => {
    const now = run.current;
    if (!now) {
      return;
    }
    if (running) {
      scanRun.progress(now.token, { checked: done, total: targets.length });
      return;
    }
    run.current = null;
    const finished = now.wentThrough || remaining.length === 0;
    scanRun.end(now.token, { finished, checked: done, likely: likely.length });
  }, [running, done, targets.length, remaining.length, likely.length]);
  useEffect(
    () => () => {
      if (run.current) {
        scanRun.end(run.current.token, { finished: false, checked: 0, likely: 0 });
        run.current = null;
      }
    },
    [],
  );
  const start = async () => {
    if (
      !enabled ||
      isLocked?.() ||
      !attemptStorage?.reserveEnding ||
      !attemptStorage.reviewEnding ||
      !attemptStorage.cancelEnding ||
      request.current ||
      !archive.current() ||
      AppState.currentState !== 'active'
    ) {
      return;
    }
    const controller = new AbortController();
    const active: ActiveScan = { controller };
    request.current = active;
    const current = () => !controller.signal.aborted && archive.current() && mayScan();
    run.current = { token: scanRun.begin({ checked: done, total: targets.length }), wentThrough: false };
    setTrimRequests({
      owner: archive,
      sources: new Map(targets.filter(({ outcome }) => outcome).map(({ id, sourceRevision }) => [id, sourceRevision])),
    });
    setRunning(true);
    const readings = new Map(owned?.readings);
    /** Heat or a Vision interruption paused it before the last video. */
    let pausedEarly = false;
    try {
      for (const clip of remaining) {
        if (!current()) {
          break;
        }
        if (!waiting.current.has(clip.id) || waiting.current.get(clip.id) !== clip.sourceRevision) {
          continue;
        }
        // A second person seen before an interruption still rules out automatic
        // answers and trims. Only an explicitly checked interval can add a loop.
        const previous = checked.hints.get(clip.id);
        const pause = (state: 'interrupted' | 'cooling') => {
          // No new evidence about this version. Keep the verified replay and
          // any earlier bystander warning through another tap while still hot,
          // or after the app left mid-read and could not read it again.
          readings.set(clip.id, {
            sourceRevision: clip.sourceRevision,
            listedMs: clip.durationMs,
            state,
            awaitingRead: checked.awaitingRead.has(clip.id),
            bystander: checked.bystanders.has(clip.id),
            playbackMs: checked.playbackLengths.get(clip.id),
            verifiedOpening: checked.verifiedOpenings.get(clip.id),
            hint: previous,
          });
          setResults({ owner: archive, readings: new Map(readings) });
        };
        active.pause = pause;
        const reading = await readOnOneDevice((signal) => readEnding(archive, clip, signal), controller.signal);
        active.pause = undefined;
        if (!current()) {
          break;
        }
        if (reading === 'cooling' || reading === 'moved') {
          pause(reading === 'cooling' ? 'cooling' : 'interrupted');
          pausedEarly = true;
          break;
        }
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
        readings.set(clip.id, {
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
        });
        setResults({ owner: archive, readings: new Map(readings) });
        if (raw?.unavailable === 1) {
          pausedEarly = true;
          break;
        }
      }
      if (run.current && current() && !pausedEarly) {
        run.current.wentThrough = true;
      }
    } finally {
      if (request.current === active) {
        request.current = null;
        setRunning(false);
      }
    }
  };
  if (!available || !archive.current() || (!targets.length && !trims && !checked.playbackLengths.size)) {
    return undefined;
  }
  const paused = running ? undefined : remaining.find(({ id }) => checked.interrupted.has(id));
  const skipReasons = new Map<string, ScanIssue>();
  for (const { id } of remaining) {
    const reason = checked.skipped.get(id);
    if (reason) {
      skipReasons.set(id, reason);
    }
  }
  return {
    running,
    isRunning: () => request.current !== null,
    start,
    stop,
    enabled,
    interrupted: !!paused,
    cooling: !!paused && checked.interrupted.get(paused.id) === 'cooling',
    trims,
    ...(checked.verifiedOpenings.size && { verifiedOpenings: checked.verifiedOpenings }),
    ...(checked.playbackLengths.size && { playbackLengths: checked.playbackLengths }),
    hints,
    defaults,
    likely,
    uncertain,
    checked: done,
    total: targets.length,
    skipped: skipReasons.size,
    skipReasons,
  };
}

export type EndingScan = NonNullable<ReturnType<typeof useEndingScan>>;
