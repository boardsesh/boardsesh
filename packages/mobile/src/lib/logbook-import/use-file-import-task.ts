import type { AuroraBoardName, ImportResult } from '@boardsesh/shared-schema';
import { totalImported } from '../integrations/aurora-file-import';
import { fileImportTask, type FileImport, type ImportStep } from '../long-tasks/adapters/file-logbook-import';
import { useScreenTask } from '../long-tasks/use-screen-task';

type DialogImport = {
  brand: AuroraBoardName | null;
  /** Where the import dialog is. Only what comes after its Import button is work. */
  phase: string | null;
  step: ImportStep | null;
  result: ImportResult | null;
  /** Set when the file was wrong, so nothing went in. */
  fileError: string | null;
};

function importNow({ phase, step, result, fileError }: DialogImport): FileImport['now'] | null {
  if (phase === 'importing') {
    return { is: 'importing', step };
  }
  if (phase === 'complete' && result) {
    return { is: 'complete', imported: totalImported(result), partial: Boolean(result.partialError) };
  }
  return phase === 'error' && fileError === null ? { is: 'failed' } : null;
}

/** The export file that goes in from the dialog in Connected apps, for the task registry. */
export function useFileImportTask(dialog: DialogImport): void {
  const now = importNow(dialog);
  useScreenTask(now && dialog.brand && fileImportTask({ brand: dialog.brand, path: '/settings/integrations', now }));
}
