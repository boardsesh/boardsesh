// The photo of a new Spraywall on its way up (`components/spray-wall/SprayWallWizardScreen.tsx`). The wizard shows it on
// the photo itself, so this is only a row. Looking for the holds after it is a task of the server (`spray-detection.ts`).

import { sprayImportRoute } from '../../spray/spray-import-progress';
import type { ScreenTask } from '../screen-task';
import { boardsWords, commonWords } from './server-job-words';

export type PhotoUpload = {
  /** Null until the server has the wall, or the one it replaces. */
  wallUuid: string | null;
  resetOfWallUuid: string | null;
  /** From 0 to 1. Null while the phone can't say. */
  progress: number | null;
  now: 'running' | 'sent' | 'failed';
  /** Null for a no that stays a no, such as too many walls. */
  retry: (() => void) | null;
};

export function photoUploadTask({ wallUuid, resetOfWallUuid, progress, now, retry }: PhotoUpload): ScreenTask {
  const { pathname: path, params } = wallUuid
    ? sprayImportRoute({ wallUuid, versionId: null, resetOfWallUuid })
    : { pathname: '/boards/spray/new', params: {} };
  const base: Omit<ScreenTask, 'state'> = {
    kind: 'spray-photo-upload',
    run: 'photo',
    title: commonWords('longTasks.photoUpload'),
    progress: progress === null ? { type: 'unknown' } : { type: 'fraction', fraction: progress },
    home: { path, params },
  };
  if (now !== 'failed') {
    return { ...base, state: { is: now === 'sent' ? 'done' : 'running' } };
  }
  const reason = boardsWords('sprayWizard.upload.failed');
  return {
    ...base,
    state: { is: 'failed', reason, isRetryable: retry !== null },
    ...(retry && { actions: { retry } }),
  };
}
