import type { VideoTrim } from '@boardsesh/video-edit';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { isLongTasksOn } from '../long-tasks/long-tasks-flag';
import { canCheckEndings, endingScan } from './ending-scan-engine';
import { viewScan, type Outcomes, type Readings, type ScanView } from './ending-scan-readings';
import type { ScanIssue } from './read-ending';
import type { ReviewClip } from './review';
import type { Archive } from './use-archive';

export { canCheckEndings } from './ending-scan-engine';
export type { VerifiedOpening } from './ending-scan-readings';
export { reviewEnding, type Ending } from './review-groups';

const NO_READINGS: Readings = new Map();

/** Accept exactly the completed suggestions on screen. Answering a clip removes its
 * outcome hint but must not drop its trim. A later import or retry needs a new tap. */
function useSuggestedTrims(clips: readonly ReviewClip[], checked: ScanView['checked']) {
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

/**
 * Tells the check which videos the review has, and pauses it when the climber turns to one of them. Closing the review
 * does neither: the check goes on (`ending-scan-engine.ts`). With the `long-tasks` flag off nothing would show it then,
 * so there it ends with the review and what it found goes too.
 */
function useTellScan(archive: Archive, clips: readonly ReviewClip[], outcomes: Outcomes | undefined, enabled: boolean) {
  /** The archive whose videos this review has seen. A review that opens has none yet, whatever is being checked. */
  const seen = useRef<Archive | null>(null);
  const wasEnabled = useRef(false);
  useEffect(() => {
    if (clips.length > 0) {
      seen.current = archive;
    }
    endingScan.look(archive, seen.current === archive ? { clips, outcomes } : null);
  }, [archive, clips, outcomes]);
  useEffect(() => {
    // Only a turn away from the list pauses it. While the review opens it is busy for a moment, and that is no turn.
    if (seen.current !== archive) {
      return;
    }
    if (wasEnabled.current && !enabled) {
      endingScan.setAside();
    }
    wasEnabled.current = enabled;
  }, [archive, clips, enabled]);
  useEffect(
    () => () => {
      if (!isLongTasksOn()) {
        endingScan.forget();
      }
    },
    [],
  );
}

/** Hints of the check, for the review that shows them. No file paths, automatic answers, logbook writes or posting. */
export function useEndingScan(
  archive: Archive,
  clips: readonly ReviewClip[],
  enabled: boolean,
  outcomes?: Outcomes,
  isLocked?: () => boolean,
) {
  const available = canCheckEndings();
  const state = useSyncExternalStore(endingScan.subscribe, endingScan.state, endingScan.state);
  useTellScan(archive, clips, outcomes, enabled);
  const isBlocked = useRef<() => boolean>(() => false);
  useEffect(() => {
    isBlocked.current = () => !enabled || !!isLocked?.();
  }, [enabled, isLocked]);
  useEffect(() => endingScan.guard(() => isBlocked.current()), []);

  const owned = state.archive === archive && archive.current() ? state : undefined;
  const running = owned?.isRunning ?? false;
  const readings = owned?.readings ?? NO_READINGS;
  const requested = owned?.requested;
  const view = useMemo(
    () => viewScan({ clips, readings, outcomes, requested, isRunning: running }),
    [clips, readings, outcomes, requested, running],
  );
  const { checked, hints, defaults, targets, remaining, likely, uncertain, done } = view;
  const trims = useSuggestedTrims(clips, checked);
  const start = useCallback(async () => {
    if (enabled && !isLocked?.()) {
      await endingScan.start();
    }
  }, [enabled, isLocked]);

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
    isRunning: () => endingScan.isRunning(archive),
    start,
    stop: endingScan.stop,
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
