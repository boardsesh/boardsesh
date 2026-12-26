import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { attemptStorage } from '../../../modules/attempt-storage/src';
import type { ReviewClip } from './review';
import type { EndingPriority } from './review-groups';
import type { OutcomeSuggestion } from './suggest-outcome';
import type { Archive } from './use-archive';

export type Ending = { loop: readonly [number, number]; priority: EndingPriority };

type Reading = { anchorMs?: number; rank?: number };

export function reviewEnding({ anchorMs, rank }: Reading, durationMs: number): Ending | null {
  if (
    !Number.isSafeInteger(durationMs) ||
    durationMs <= 0 ||
    anchorMs === undefined ||
    !Number.isFinite(anchorMs) ||
    anchorMs < 0 ||
    anchorMs >= durationMs
  ) {
    return null;
  }
  const start = Math.max(0, Math.min(anchorMs - 3500, durationMs - 5000));
  const score = rank !== undefined && Number.isFinite(rank) && rank <= 1 ? rank : 0;
  const fallback = score >= 0.5 ? 'check' : 'replay';
  return {
    loop: [start / 1000, Math.min(durationMs, start + 5000) / 1000],
    priority: score >= 0.8 ? 'possible' : fallback,
  };
}

const empty = new Map<string, Ending>();
type Results = {
  owner: Archive;
  hints: ReadonlyMap<string, Ending>;
  visited: ReadonlySet<string>;
  interruptedAt?: string;
};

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
  const pending = useMemo(() => clips.filter((clip) => !clip.missing && clip.outcome === null), [clips]);
  const waiting = useRef(new Set<string>());
  useEffect(() => {
    waiting.current = new Set(pending.map(({ id }) => id));
    if (!pending.length) {
      stop();
    }
  }, [pending, stop]);
  const hints = useMemo(() => {
    if (!checked) {
      return empty;
    }
    const visible = new Map<string, Ending>();
    for (const { id } of pending) {
      const hint = checked.hints.get(id);
      if (hint) {
        // Keep the replay on a conflicting logbook default without suggesting two outcomes.
        const conflict = outcomes?.get(id)?.outcome === 'try' && hint.priority === 'possible';
        visible.set(id, conflict ? { ...hint, priority: 'check' } : hint);
      }
    }
    return visible;
  }, [pending, checked, outcomes]);
  const likely = pending.filter(({ id }) => hints.get(id)?.priority === 'possible');
  const uncertain = pending.find(({ id }) => hints.get(id)?.priority === 'check');
  const remaining = pending.filter(({ id }) => !checked?.visited.has(id));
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
        // Check the archive row and size again just before reading its local bytes.
        if (archive.uri(clip.id)) {
          try {
            const token = attemptStorage.reserveEnding();
            const cancel = () => attemptStorage?.cancelEnding?.(token);
            controller.signal.addEventListener('abort', cancel, { once: true });
            try {
              const raw = await attemptStorage.reviewEnding(token, archive.key, clip.id);
              if (raw.unavailable === 1) {
                if (current()) {
                  setResults({ owner: archive, hints: found, visited, interruptedAt: clip.id });
                }
                break;
              }
              const hint = reviewEnding(raw, clip.durationMs);
              if (hint) {
                found.set(clip.id, hint);
              }
            } finally {
              controller.signal.removeEventListener('abort', cancel);
            }
          } catch {
            // An unreadable recording stays available for normal review.
          }
        }
        if (current()) {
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
  if (!available || !archive.current() || !pending.length) {
    return undefined;
  }
  return {
    running,
    start,
    stop,
    enabled,
    interrupted: !running && remaining.some(({ id }) => id === checked?.interruptedAt),
    hints,
    likely,
    uncertain,
    checked: pending.length - remaining.length,
    total: pending.length,
  };
}

export type EndingScan = NonNullable<ReturnType<typeof useEndingScan>>;
