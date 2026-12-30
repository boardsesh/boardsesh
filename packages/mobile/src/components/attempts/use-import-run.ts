import { useSyncExternalStore } from 'react';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { runTaskId } from '../../lib/long-tasks/adapters/import-run-record';

/** The import at work, or the last one. Null with none, and with the `video-import-wizard` flag off. */
export const useImportRun = () =>
  useSyncExternalStore(importPipeline.subscribe, importPipeline.snapshot, () => null as ImportRun | null);

const cardTaskId = (): string | null => {
  const run = importPipeline.snapshot();
  return run?.picked ? runTaskId(run) : null;
};

/** The task of the import that Home has a card for (`HomeImportHero`). It only changes with the import. */
export const useImportCardTaskId = () => useSyncExternalStore(importPipeline.subscribe, cardTaskId, () => null);
