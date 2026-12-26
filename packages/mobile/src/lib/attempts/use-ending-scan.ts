import type { VideoTrim } from '@boardsesh/video-edit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import type { ReviewClip } from './review';
import { reconcileEndings, reviewEnding, type Ending } from './review-groups';
import type { OutcomeSuggestion } from './suggest-outcome';
import type { Archive } from './use-archive';

export { reviewEnding, type Ending } from './review-groups';

type Results = {
  owner: Archive;
  hints: ReadonlyMap<string, Ending>;
  visited: ReadonlySet<string>;
  interruptedAt?: string;
};

/** Accept exactly the completed suggestions on screen. Answering a clip removes its
 * outcome hint but must not drop its trim. A later import or retry needs a new tap. */
function useSuggestedTrims(clips: readonly ReviewClip[], checked?: Results) {
  // Each validated reading owns a fresh trim object. Declining it should survive
  // a later batch action, but never transfer to another reading or archive.
  const [choices, setChoices] = useState<ReadonlyMap<VideoTrim, boolean>>(() => new Map());
  return useMemo(() => {
    if (!checked) {
      return undefined;
    }
    const offered = new Map<string, VideoTrim>();
    const selected = new Map<string, VideoTrim>();
    const remaining: VideoTrim[] = [];
    for (const { id, missing } of clips) {
      const trim = checked.hints.get(id)?.trim;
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

/** Ephemeral hints. No file paths, automatic answers, logbook writes or posting. */
export function useEndingScan(
  archive: Archive,
  clips: readonly ReviewClip[],
  enabled: boolean,
  outcomes?: ReadonlyMap<string, OutcomeSuggestion>,
) {
  const [results, setResults] = useState<Results>();
  const [running, setRunning] = useState(false);
  const request = useRef<AbortController | null>(null);
  const stop = useCallback(() => {
    request.current?.abort();
    request.current = null;
    setRunning(false);
  }, []);

  const available = !!(attemptStorage?.reserveEnding && attemptStorage.cancelEnding && attemptStorage.reviewEnding);
  useEffect(() => {
    stop();
    if (!enabled || !available) {
      return;
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        stop();
      }
    });
    return () => {
      subscription.remove();
      request.current?.abort();
      request.current = null;
    };
  }, [archive, enabled, available, stop]);

  const checked = results?.owner === archive && archive.current() ? results : undefined;
  const trims = useSuggestedTrims(clips, checked);
  const readable = useMemo(() => clips.filter((clip) => !clip.missing && !clip.link && clip.outcome === null), [clips]);
  const remaining = useMemo(() => readable.filter(({ id }) => !checked?.visited.has(id)), [readable, checked]);
  const waiting = useRef(new Set<string>());
  useEffect(() => {
    waiting.current = new Set(remaining.map(({ id }) => id));
    if (!remaining.length) {
      stop();
    }
  }, [remaining, stop]);
  const { hints, defaults } = useMemo(
    () => reconcileEndings(readable, outcomes, checked),
    [readable, checked, outcomes],
  );
  const likely = readable.filter(({ id }) => hints.get(id)?.priority === 'possible');
  const uncertain = readable.find(({ id }) => hints.get(id)?.priority === 'check');
  const start = async () => {
    if (
      !enabled ||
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
    request.current = controller;
    const current = () => !controller.signal.aborted && archive.current() && AppState.currentState === 'active';
    setRunning(true);
    const visited = new Set(checked?.visited);
    const found = new Map(checked?.hints);
    try {
      for (const clip of remaining) {
        if (!current()) {
          break;
        }
        if (!waiting.current.has(clip.id)) {
          continue;
        }
        // A second person seen before an interruption still rules out automatic
        // answers and trims. Only an explicitly checked interval can add a loop.
        const previous = found.get(clip.id);
        const reviewOnly = previous?.priority === 'check' && previous.needsConfirmation;
        let hint: Ending | null = reviewOnly ? previous : null;
        // Check the archive row and size again just before reading its local bytes.
        if (archive.uri(clip.id)) {
          try {
            const token = attemptStorage.reserveEnding();
            const cancel = () => attemptStorage?.cancelEnding?.(token);
            controller.signal.addEventListener('abort', cancel, { once: true });
            try {
              const raw = await attemptStorage.reviewEnding(token, archive.key, clip.id);
              if (!reviewOnly || 'reviewOnlyStartMs' in raw) {
                hint = reviewEnding(raw, clip.durationMs);
              }
              if (raw.unavailable === 1) {
                if (current()) {
                  if (hint?.priority === 'check') {
                    found.set(clip.id, hint);
                  }
                  setResults({ owner: archive, hints: found, visited, interruptedAt: clip.id });
                }
                break;
              }
            } finally {
              controller.signal.removeEventListener('abort', cancel);
            }
          } catch {
            // An unreadable recording stays available for normal review.
          }
        }
        if (current()) {
          // Clear an ordinary provisional replay if the retry found none.
          if (hint) {
            found.set(clip.id, hint);
          } else {
            found.delete(clip.id);
          }
          visited.add(clip.id);
          setResults({ owner: archive, hints: new Map(found), visited: new Set(visited) });
        }
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setRunning(false);
      }
    }
  };
  if (!available || !archive.current() || (!readable.length && !trims)) {
    return undefined;
  }
  return {
    running,
    isRunning: () => request.current !== null,
    start,
    stop,
    enabled,
    interrupted: !running && remaining.some(({ id }) => id === checked?.interruptedAt),
    trims,
    hints,
    defaults,
    likely,
    uncertain,
    checked: readable.length - remaining.length,
    total: readable.length,
  };
}

export type EndingScan = NonNullable<ReturnType<typeof useEndingScan>>;
