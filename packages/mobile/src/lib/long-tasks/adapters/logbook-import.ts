// Bringing a logbook over from Kilter, Tension or another Aurora board, one job per brand. The list is asked for by the
// Home card and by the import screens (`logbook-import/use-logbook-imports.ts`).

import { boardTypeLabel } from '@boardsesh/board-constants';
import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import type { TaskState } from '@boardsesh/long-tasks';
import { LOGBOOK_IMPORTS_QUERY_KEY } from '../../logbook-import/logbook-import-query-keys';
import type { ServerJob, ServerJobKind } from './server-jobs';
import { commonWords, settingsWords } from './server-job-words';

/** MoonBoard's copy is in this list too, but it has a kind of its own: `moonboard-import.ts`. */
const OTHER_KIND = 'moonboard';

function stateOf({ state, ticksAdded }: LogbookImportStatus): TaskState | null {
  switch (state) {
    case 'QUEUED':
      return { is: 'queued' };
    case 'COPYING':
      return { is: 'running' };
    case 'DONE':
      return {
        is: 'done',
        result:
          ticksAdded > 0
            ? settingsWords('importLogbook.status.doneCount', { count: ticksAdded })
            : settingsWords('importLogbook.status.done'),
      };
    // Neither can start over from here: the import screen asks for the login. `FAILED` is a first copy that broke off
    // with a login that still works, as MoonBoard's without a reason, so it says the same.
    case 'FAILED':
      return {
        is: 'failed',
        reason: settingsWords('aurora.moonboard.logbookImport.ready.stopped'),
        isRetryable: false,
      };
    case 'NEEDS_RELINK':
      return { is: 'failed', reason: settingsWords('importLogbook.status.signInAgain'), isRetryable: false };
    default:
      return null;
  }
}

function jobOf(row: LogbookImportStatus): ServerJob | null {
  const { boardType } = row;
  const state = boardType === OTHER_KIND ? null : stateOf(row);
  return (
    state && {
      key: boardType,
      title: commonWords('longTasks.logbookImport', { board: boardTypeLabel(boardType) }),
      ...(state.is === 'queued' && { subtitle: settingsWords('importLogbook.status.queued') }),
      ...(state.is === 'running' && { subtitle: settingsWords('importLogbook.status.copying') }),
      state,
      home:
        state.is === 'done' ? { path: '/logbook-arrival', params: { board: boardType } } : { path: '/import-logbook' },
    }
  );
}

export const logbookImportJobs: ServerJobKind = {
  kind: 'logbook-import',
  // The server says it with the logbook arrival push (`logbook_import_arrived`, docs/product/logbook-import-onboarding.md).
  // Nothing says that it failed.
  notifyOnDone: 'failure-only',
  reads: {
    [LOGBOOK_IMPORTS_QUERY_KEY[0]]: ({ data }) => ({
      jobs: (data as readonly LogbookImportStatus[]).flatMap((row) => jobOf(row) ?? []),
      covers: () => true,
    }),
  },
};
