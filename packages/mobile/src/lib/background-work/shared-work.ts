// The app's one way to the task that keeps it running in the background (`share-work.ts`). Posting, the check
// of how videos end and an import each take a handle from here, never the module itself, so none ends another's card.

import * as backgroundWork from '../../../modules/background-work/src/index';
import { mediaWork } from './media-work';
import { shareWork } from './share-work';

export const sharedWork = shareWork(backgroundWork);

/** Posting videos (`KeepPostsRunning`). */
export const postingWork = sharedWork.source('posting');

/** Checking how videos end (`KeepScanRunning`). */
export const scanTasks = mediaWork ? shareWork(mediaWork) : sharedWork;
export const scanWork = scanTasks.source('scan');

/** Copying picked videos into the app, Android only (`import-pipeline/keep-importing.ts`). */
export const importWork = sharedWork.source('import');

/** Making a board available offline, once the climber asked for it (`long-tasks/background/board-download-kind.ts`). */
export const downloadWork = sharedWork.source('board-download');
