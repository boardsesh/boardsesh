// Finding the tries in one long video, adding the ones that were chosen as clips, and looking through several videos
// (`components/attempts/use-turn-review.ts`, `use-batch-turns.ts`). The model says nothing while it reads a video, so
// one video has no number. All of it stops when the review closes or the app goes away.

import type { TaskState } from '@boardsesh/long-tasks';
import { commonWords, videoWords } from './server-job-words';
import type { ScreenTask } from '../screen-task';

const KIND = 'find-tries';
const HOME = { path: '/review-videos' };
const failed = (key: string, isRetryable: boolean): TaskState => ({
  is: 'failed',
  reason: videoWords(key),
  isRetryable,
});
const COOLING = failed('turns.cooling', true);

export type TurnScanWork = {
  owner: string;
  clipId: string;
  now: 'reading' | 'read' | 'cooling' | 'failed';
  stop: () => void;
  retry: () => void;
};

export function turnScanTask({ owner, clipId, now, stop, retry }: TurnScanWork): ScreenTask {
  const states: Record<TurnScanWork['now'], TaskState> = {
    reading: { is: 'running' },
    read: { is: 'done' },
    cooling: COOLING,
    failed: failed('turns.failed', true),
  };
  const state = states[now];
  return {
    kind: KIND,
    run: clipId,
    owner,
    title: commonWords('longTasks.findingTries'),
    progress: { type: 'unknown' },
    state,
    home: HOME,
    ...(state.is === 'running' && { actions: { stop } }),
    ...(state.is === 'failed' && { actions: { retry } }),
  };
}

export type TurnCopyWork = { owner: string; clipId: string; added: number; total: number };

/** Its row has no Stop: "Stop check" is what the kind says, and this is no check. The page has Cancel. */
export const turnCopyTask = ({ owner, clipId, added, total }: TurnCopyWork): ScreenTask => ({
  kind: KIND,
  run: `${clipId}:clips`,
  owner,
  title: commonWords('longTasks.addingClips'),
  progress: { type: 'units', done: added, total, unit: 'videos' },
  state: { is: added >= total ? 'done' : 'running' },
  home: HOME,
});

export type TurnBatchWork = {
  owner: string;
  /** Null while no video is looked at. */
  progress: { checked: number; total: number } | null;
  isCooling: boolean;
  stop: () => void;
  start: () => void;
};

/** The pass over several long videos. It has no page of its own: the list of videos says how far it is. */
export function turnBatchTask({ owner, progress, isCooling, stop, start }: TurnBatchWork): ScreenTask | null {
  if (!progress && !isCooling) {
    return null;
  }
  return {
    kind: KIND,
    run: 'batch',
    owner,
    title: commonWords('longTasks.findingTries'),
    progress: progress
      ? { type: 'units', done: progress.checked, total: progress.total, unit: 'videos' }
      : { type: 'unknown' },
    state: progress ? { is: 'running' } : COOLING,
    home: HOME,
    actions: progress ? { stop } : { retry: start },
  };
}
