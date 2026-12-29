import type { TaskRecord } from '@boardsesh/long-tasks';
import { useState } from 'react';
import { turnCopyTask, turnScanTask, type TurnScanWork } from '../../lib/long-tasks/adapters/find-tries';
import type { ScreenTask } from '../../lib/long-tasks/screen-task';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import type { TurnProps, useTurnReview } from './use-turn-review';

type Session = Pick<ReturnType<typeof useTurnReview>, 'scanning' | 'error' | 'progress' | 'stop' | 'retry'>;

/** What one long video is at, for the task registry: being read, or giving off the clips that were chosen. */
export function useTurnTask(
  { archive, clip }: Pick<TurnProps, 'archive' | 'clip'>,
  session: Session,
): TaskRecord | null {
  const { scanning, error, progress, stop, retry } = session;
  // Splits from the pass over several videos open here without a reading.
  const [hasRead, setHasRead] = useState(scanning);
  if (scanning && !hasRead) {
    setHasRead(true);
  }
  const { owner } = archive;
  const reading = (): TurnScanWork['now'] => (scanning ? 'reading' : (error ?? 'read'));
  const resolveTask = (): ScreenTask | null => {
    if (progress) {
      const { index, total, isOver } = progress;
      return turnCopyTask({ owner, clipId: clip.id, added: isOver ? total : index - 1, total });
    }
    return hasRead ? turnScanTask({ owner, clipId: clip.id, now: reading(), stop, retry }) : null;
  };
  return useScreenTask(resolveTask());
}
