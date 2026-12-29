import type { VideoTrim } from '@boardsesh/video-edit';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useKeepAwakeWhile } from '../../hooks/use-keep-awake-while';
import { copyTurns } from '../../lib/attempts/copy-turns';
import { readTurns, type TurnScan } from '../../lib/attempts/read-ending';
import { letTrackClose } from '../../lib/long-tasks/let-track-close';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import type { ReviewClip } from '../../lib/attempts/review';
import { turnKey, type TurnSuggestions } from '../../lib/attempts/turns';
import type { Archive } from '../../lib/attempts/use-archive';

export type TurnProps = {
  archive: Archive;
  clip: ReviewClip;
  focused: boolean;
  suggestions?: TurnSuggestions;
  back: () => void;
  onAdded: (copy: ReviewClip) => void;
  onReview: () => void;
};

/** `isOver`: all of them are added, and the page shows that before it goes on. */
type Progress = { index: number; total: number; isOver?: boolean };

export function useTurnReview({ archive, clip, focused, onAdded, onReview, suggestions }: TurnProps) {
  const [result, setResult] = useState<TurnScan | undefined>(suggestions);
  const { breaks, openedMs } = result ?? {};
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
    const finish = (reading?: TurnScan) => {
      if (operation.current === controller) {
        operation.current = null;
        if (archive.current()) {
          setResult(controller.signal.aborted || !reading ? { breaks: 'failed' } : reading);
        }
      }
    };
    if (AppState.currentState !== 'active') {
      finish();
    } else {
      void readTurns(archive, source, controller.signal).then(finish, () => finish());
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
      await copyTurns(archive, { ...source, openedMs }, parts, controller.signal, (part, saved) => {
        completed++;
        if (archive.current()) {
          onAdded(saved);
          setAdded((keys) => new Set([...keys, turnKey(part)]));
          setProgress({ index: Math.min(completed + 1, parts.length), total: parts.length });
        }
      });
      if (!controller.signal.aborted && isLongTasksOn()) {
        setProgress({ index: parts.length, total: parts.length, isOver: true });
        await letTrackClose(controller.signal);
      }
      // Asked after that pause: Cancel is still there during it.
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
    openedMs,
    error: typeof breaks === 'string' ? breaks : undefined,
    suggestions: typeof breaks === 'string' ? [] : (breaks ?? []),
    retry: () => {
      if (!operation.current && visible.current) {
        setResult(undefined);
      }
    },
  };
}
