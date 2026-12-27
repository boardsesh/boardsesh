import type { VideoTrim } from '@boardsesh/video-edit';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { copyTurns } from '../../lib/attempts/copy-turns';
import { readTurns } from '../../lib/attempts/read-ending';
import type { ReviewClip } from '../../lib/attempts/review';
import { turnBreaks, turnKey, type TurnBreak, type TurnResult } from '../../lib/attempts/turns';
import type { Archive } from '../../lib/attempts/use-archive';

export type TurnProps = {
  archive: Archive;
  clip: ReviewClip;
  focused: boolean;
  back: () => void;
  onAdded: (copy: ReviewClip) => void;
  onReview: () => void;
};

type Progress = { index: number; total: number };

export function useTurnReview({ archive, clip, focused, onAdded, onReview }: TurnProps) {
  const [result, setResult] = useState<TurnResult>();
  const [progress, setProgress] = useState<Progress>();
  const [added, setAdded] = useState<ReadonlySet<string>>(() => new Set());
  const [failed, setFailed] = useState(false);
  const operation = useRef<AbortController | null>(null);
  // An archive revision (including a just-added clip) replaces the inbox objects.
  // A change of source closes this screen in useVideoReview.
  const source = useRef(clip).current;
  const visible = useRef(false);
  const scanning = result === undefined;
  useKeepAwakeWhile(focused && (scanning || !!progress), 'review-turns');

  useLayoutEffect(() => {
    visible.current = focused;
    const change = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        operation.current?.abort();
      }
    });
    return () => {
      visible.current = false;
      change.remove();
      operation.current?.abort();
    };
  }, [focused]);

  useEffect(() => {
    if (!focused || !scanning || operation.current) {
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    const finish = (reading: TurnResult) => {
      if (operation.current === controller) {
        operation.current = null;
        if (archive.current()) {
          setResult(controller.signal.aborted ? 'failed' : reading);
        }
      }
    };
    if (AppState.currentState !== 'active') {
      finish('failed');
    } else {
      void readTurns(archive, source, controller.signal)
        .then((raw) => finish(turnBreaks(raw, source.durationMs)))
        .catch(() => finish('failed'));
    }
    return () => {
      if (operation.current === controller) {
        operation.current = null;
        controller.abort();
      }
    };
  }, [archive, focused, scanning, source]);

  const copy = async (ranges: readonly VideoTrim[]) => {
    const parts = ranges.filter((part) => !added.has(turnKey(part)));
    if (
      !parts.length ||
      scanning ||
      !visible.current ||
      operation.current ||
      !archive.current() ||
      AppState.currentState !== 'active'
    ) {
      return;
    }
    const controller = new AbortController();
    operation.current = controller;
    setFailed(false);
    setProgress({ index: 1, total: parts.length });
    let completed = 0;
    try {
      await copyTurns(archive, source, parts, controller.signal, (part, saved) => {
        completed++;
        if (archive.current()) {
          onAdded(saved);
          setAdded((keys) => new Set([...keys, turnKey(part)]));
          setProgress({ index: Math.min(completed + 1, parts.length), total: parts.length });
        }
      });
      if (!controller.signal.aborted && visible.current && archive.current()) {
        onReview();
      }
    } catch {
      if (archive.current() && !controller.signal.aborted) {
        setFailed(true);
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        setProgress(undefined);
      }
    }
  };
  return {
    progress,
    added,
    failed,
    copy,
    scanning,
    stop: () => operation.current?.abort(),
    error: typeof result === 'string' ? result : undefined,
    suggestions: (typeof result === 'string' ? [] : (result ?? [])) as readonly TurnBreak[],
    retry: () => {
      if (!operation.current && visible.current) {
        setResult(undefined);
      }
    },
  };
}
