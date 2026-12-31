import { useSyncExternalStore } from 'react';
import { hiddenImportCard, isCardHidden } from '../../lib/attempts/hidden-import-card';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import type { ImportRun } from '../../lib/attempts/import-pipeline/state';
import { currentArchive } from '../../lib/attempts/use-archive';
import { isAtWork } from '../../lib/long-tasks/adapters/import-run-phases';
import { runTaskId } from '../../lib/long-tasks/adapters/import-run-record';

/** The import at work, or the last one. Null with none. */
export const useImportRun = () =>
  useSyncExternalStore(importPipeline.subscribe, importPipeline.snapshot, () => null as ImportRun | null);

export const useReadyImport = () =>
  useSyncExternalStore(importPipeline.subscribe, importPipeline.readyImport, () => null);

/** What they answered, skipped or left out of that import. */
export const useImportPass = () => useSyncExternalStore(importPipeline.subscribe, importPipeline.pass, () => null);

/** Whether it is known if the last launch left an import. */
export const useIsResumeSettled = () =>
  useSyncExternalStore(importPipeline.subscribe, importPipeline.isResumeSettled, () => false);

/** What the ✕ of Home's import card hid. */
export const useHiddenImport = (library: string) =>
  useSyncExternalStore(
    hiddenImportCard.subscribe,
    () => hiddenImportCard.of(library),
    () => null,
  );

/** A hidden card says nothing of an import that still goes on or asks something, so then "Running now" does. */
const cardTaskId = (): string | null => {
  const run = importPipeline.snapshot();
  const archive = currentArchive();
  if (!run?.picked || !archive) {
    return null;
  }
  const isGoing = isAtWork(run) || run.phase === 'waiting';
  return isGoing && isCardHidden(hiddenImportCard.of(archive.key), run.id) ? null : runTaskId(run);
};
const subscribeCard = (listener: () => void) => {
  const leaves = [importPipeline.subscribe(listener), hiddenImportCard.subscribe(listener)];
  return () => leaves.forEach((leave) => leave());
};

/** The task of the import that Home has a card for (`HomeImportHero`). It only changes with the import and its ✕. */
export const useImportCardTaskId = () => useSyncExternalStore(subscribeCard, cardTaskId, () => null);
