// An Aurora export file that goes into the logbook, from "Bring your logbook" and from Connected apps. The server says
// which step it is at and nothing about the whole, so there is no number. Nothing can stop it. The stream runs on when
// the screen closes, but only the screen hears it, so the row goes with the screen.

import type { AuroraBoardName, ImportProgressEvent } from '@boardsesh/shared-schema';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { TaskState } from '@boardsesh/long-tasks';
import { commonWords, settingsWords } from './server-job-words';
import type { ScreenTask } from '../screen-task';

export type ImportStep = Extract<ImportProgressEvent, { type: 'progress' }>['step'];
export type FileImport = {
  brand: AuroraBoardName;
  /** Where the screen is. */
  path: '/import-logbook' | '/settings/integrations';
  now:
    | { is: 'importing'; step: ImportStep | null }
    | { is: 'complete'; imported: number; partial: boolean }
    /** The file has to be picked again, so there is no Try again. */
    | { is: 'failed' };
};

function stateOf(now: FileImport['now']): TaskState {
  switch (now.is) {
    case 'importing':
      return { is: 'running' };
    case 'complete':
      return {
        is: 'done',
        result: now.partial
          ? settingsWords('importLogbook.file.partial')
          : settingsWords('importLogbook.file.completeBody', { count: now.imported }),
      };
    case 'failed':
      return { is: 'failed', reason: settingsWords('aurora.mobile.importFailed'), isRetryable: false };
  }
}

export const fileImportTask = ({ brand, path, now }: FileImport): ScreenTask => ({
  kind: 'file-logbook-import',
  run: brand,
  title: commonWords('longTasks.logbookImport', { board: boardTypeLabel(brand) }),
  ...(now.is === 'importing' && now.step && { subtitle: settingsWords(`aurora.import.steps.${now.step}`) }),
  progress: { type: 'unknown' },
  state: stateOf(now),
  home: { path },
});
