import { LONGEST_MS, trimLength } from '@boardsesh/video-edit';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';
import { isImporting } from '../../lib/attempts/import-job-state';
import { readTurns } from '../../lib/attempts/read-ending';
import type { ReviewClip } from '../../lib/attempts/review';
import { turnBatchTask } from '../../lib/long-tasks/adapters/find-tries';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import type { TurnSuggestions } from '../../lib/attempts/turns';
import type { Archive } from '../../lib/attempts/use-archive';
import type { EndingScan, VerifiedOpening } from '../../lib/attempts/use-ending-scan';
import { canSplit } from './can-split';
import type { useReviewClips } from './use-review-clips';

type Options = {
  archive: Archive;
  inbox: ReturnType<typeof useReviewClips>;
  endings?: EndingScan;
  enabled: boolean;
  open: (source: ReviewClip, suggestions: TurnSuggestions) => void;
};

type Result = {
  source: ReviewClip;
  opening?: VerifiedOpening;
  result: TurnSuggestions | 'failed' | 'duration';
  seen?: boolean;
};
type Results = { owner: Archive; byId: ReadonlyMap<string, Result> };
type Progress = { checked: number; total: number };

export function sameTurnSource(clip: ReviewClip, source: ReviewClip) {
  return (
    !clip.missing &&
    clip.id === source.id &&
    clip.addedAt === source.addedAt &&
    clip.version === source.version &&
    clip.sourceRevision === source.sourceRevision &&
    clip.durationMs === source.durationMs &&
    clip.link === source.link
  );
}

/** A separate foreground pass. The user reviews the proposed breaks before making any copies. */
export function useBatchTurns({ archive, inbox, endings, enabled, open }: Options) {
  const { t } = useTranslation('video');
  const [results, setResults] = useState<Results>();
  const [progress, setProgress] = useState<Progress>();
  const [cooling, setCooling] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const available = enabled && !isImporting(inbox.job);
  const running = !!progress;
  const stop = () => operation.current?.abort();
  useLayoutEffect(() => () => operation.current?.abort(), [archive, available]);

  const current = results?.owner === archive ? results.byId : undefined;
  const knownOpening = (clip: ReviewClip) => endings?.verifiedOpenings?.get(clip.id);
  // A later finish check can verify a different timeline or resolve a previous
  // mismatch. Discard conflicting cues even if Photos reports the same edit.
  const cached = (clip: ReviewClip) => {
    const hit = current?.get(clip.id);
    if (!hit || !sameTurnSource(clip, hit.source)) {
      return undefined;
    }
    const opening = knownOpening(clip);
    if (
      opening &&
      opening !== hit.opening &&
      (typeof hit.result === 'string' || hit.result.openedMs !== opening.durationMs)
    ) {
      return undefined;
    }
    return hit;
  };
  const candidates = inbox.clips.filter((clip) => {
    const trim = endings?.trims?.selected.get(clip.id);
    const saved = cached(clip)?.result;
    const opened = typeof saved === 'object' ? saved.openedMs : undefined;
    const playback = opened ?? knownOpening(clip)?.durationMs ?? clip.durationMs;
    return (
      (!trim || trimLength({ trim }) > LONGEST_MS) &&
      playback > LONGEST_MS &&
      !clip.needsConfirmation &&
      endings?.skipReasons.get(clip.id) !== 'duration' &&
      canSplit(clip)
    );
  });
  const pending: ReviewClip[] = [];
  const found: { source: ReviewClip; result: TurnSuggestions }[] = [];
  let failed = 0;
  let reviewed = 0;
  let mismatched = 0;
  for (const clip of candidates) {
    const hit = cached(clip);
    if (!hit) {
      pending.push(clip);
    } else if (hit.result === 'failed') {
      pending.push(clip);
      failed++;
    } else if (hit.result === 'duration') {
      mismatched++;
    } else if (hit.seen) {
      reviewed++;
    } else if (hit.result.breaks.length) {
      found.push({ source: clip, result: hit.result });
    }
  }

  // A Photos edit can arrive while another original is being scanned.
  const waiting = useRef(new Map<string, ReviewClip>());
  useLayoutEffect(() => {
    waiting.current = new Map(pending.map((clip) => [clip.id, clip]));
  }, [pending]);

  const remember = (result: Result) => {
    setResults((previous) => {
      const byId = new Map(previous?.owner === archive ? previous.byId : undefined);
      byId.set(result.source.id, { ...result, opening: knownOpening(result.source) });
      return { owner: archive, byId };
    });
  };
  const blocked = () => !available || inbox.isLocked() || !inbox.active() || endings?.isRunning() || operation.current;
  const start = () => {
    if (blocked() || !pending.length || AppState.currentState !== 'active') {
      return;
    }
    void inbox.run(async () => {
      const controller = new AbortController();
      operation.current = controller;
      const { signal } = controller;
      const watching = AppState.addEventListener('change', (state) => {
        if (state !== 'active') {
          controller.abort();
        }
      });
      setCooling(false);
      const active = () => !signal.aborted && inbox.active() && AppState.currentState === 'active';
      try {
        for (const [checked, source] of pending.entries()) {
          if (!active()) {
            break;
          }
          const latest = waiting.current.get(source.id);
          if (!latest || !sameTurnSource(latest, source)) {
            continue;
          }
          setProgress({ checked, total: pending.length });
          const scan = await readTurns(archive, source, signal, LONGEST_MS).catch(() => undefined);
          if (!active()) {
            break;
          }
          if (scan?.breaks === 'cooling') {
            setCooling(true);
            break;
          }
          if (!scan || scan.breaks === 'failed') {
            remember({ source, result: scan?.issue === 'duration' ? 'duration' : 'failed' });
            // Native interruption can reach us before the AppState event.
            if (scan?.issue === 'interrupted') {
              break;
            }
            continue;
          }
          remember({ source, result: { breaks: scan.breaks, openedMs: scan.openedMs } });
        }
      } finally {
        watching.remove();
        operation.current = null;
        setProgress(undefined);
      }
    }, t('turns.failed'));
  };
  const review = () => {
    const first = found[0];
    if (blocked() || !first) {
      return;
    }
    remember({ ...first, seen: true });
    open(first.source, first.result);
  };
  useScreenTask(turnBatchTask({ owner: archive.owner, progress: progress ?? null, isCooling: cooling, stop, start }));
  if (!candidates.length && !running) {
    return undefined;
  }
  return {
    progress,
    cooling,
    start,
    stop,
    review,
    failed,
    reviewed,
    mismatched,
    disabled: !available || inbox.busy || !!endings?.running,
    pending: pending.length,
    found: found.length,
  };
}

export type BatchTurns = NonNullable<ReturnType<typeof useBatchTurns>>;
