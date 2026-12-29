import { useEffect, useState } from 'react';
import { photoUploadTask, type PhotoUpload } from '../../lib/long-tasks/adapters/spray-photo-upload';
import { isLongTasksOn } from '../../lib/long-tasks/long-tasks-flag';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import type { AddWallState } from './add-wall-machine';

type Uploading = Pick<AddWallState, 'wall' | 'draft' | 'upload'>;

/** How long the row still says that the photo is up. The wizard goes on for much longer. */
export const SENT_SHOWS_MS = 2_000;

function uploadNow({ draft, upload }: Uploading): PhotoUpload['now'] | null {
  if (upload.running) {
    return 'running';
  }
  if (upload.error !== null) {
    return 'failed';
  }
  // A wall that was opened again has a photo that nobody sent just now.
  return draft && upload.attempts > 0 ? 'sent' : null;
}

/** The wizard's photo on its way up, for the task registry. */
export function usePhotoUploadTask(state: Uploading, resetOfWallUuid: string | null, retry: () => void): void {
  const { wall, upload } = state;
  const now = uploadNow(state);
  const [isOver, setIsOver] = useState(false);
  useEffect(() => {
    if (now !== 'sent' || !isLongTasksOn()) {
      return;
    }
    const timer = setTimeout(() => setIsOver(true), SENT_SHOWS_MS);
    return () => {
      clearTimeout(timer);
      // The next photo has its own moment.
      setIsOver(false);
    };
  }, [now]);
  const isShown = now !== null && !(now === 'sent' && isOver);
  useScreenTask(
    isShown
      ? photoUploadTask({
          wallUuid: wall?.wallUuid ?? null,
          resetOfWallUuid,
          progress: upload.progress,
          now,
          retry: upload.final ? null : retry,
        })
      : null,
  );
}
