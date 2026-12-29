import { photoUploadTask, type PhotoUpload } from '../../lib/long-tasks/adapters/spray-photo-upload';
import { useScreenTask } from '../../lib/long-tasks/use-screen-task';
import type { AddWallState } from './add-wall-machine';

type Uploading = Pick<AddWallState, 'wall' | 'draft' | 'upload'>;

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
  useScreenTask(
    now &&
      photoUploadTask({
        wallUuid: wall?.wallUuid ?? null,
        resetOfWallUuid,
        progress: upload.progress,
        now,
        retry: upload.final ? null : retry,
      }),
  );
}
