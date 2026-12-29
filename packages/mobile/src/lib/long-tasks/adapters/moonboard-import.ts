// The once-off copy of a MoonBoard logbook, one job per request. `MoonBoardImportStatusPoller` follows it with every
// screen closed, for as long as it is under way.

import { boardTypeLabel } from '@boardsesh/board-constants';
import type { TaskState, Words } from '@boardsesh/long-tasks';
import type { QueryClient } from '@tanstack/react-query';
import type { MoonBoardImportStatus } from '../../moonboard-import/moonboard-import-api';
import { moonBoardImportStepFor } from '../../moonboard-import/moonboard-import-flow';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from '../../moonboard-import/moonboard-import-query-keys';
import { requestMoonBoardImportAgain } from '../../moonboard-import/request-moonboard-import-again';
import type { ServerJob, ServerJobKind } from './server-jobs';
import { commonWords, settingsWords } from './server-job-words';

type Import = NonNullable<MoonBoardImportStatus['import']>;

function stateOf({ status, reason }: Import, canRetry: boolean): TaskState {
  switch (status) {
    case 'pending':
      return { is: 'queued' };
    case 'running':
      return { is: 'running' };
    case 'retryable':
      return { is: 'waiting', reason: 'server' };
    case 'complete':
      return { is: 'done', result: settingsWords('importLogbook.status.done') };
    case 'cancelled':
      return { is: 'stopped' };
    case 'needs-attention':
      return {
        is: 'failed',
        reason: settingsWords(
          reason === null ? 'aurora.moonboard.logbookImport.ready.stopped' : 'importLogbook.status.signInAgain',
        ),
        isRetryable: canRetry,
      };
  }
}

const PHASES: Partial<Record<Import['status'], Words>> = {
  pending: settingsWords('importLogbook.status.queued'),
  running: settingsWords('importLogbook.status.copying'),
  retryable: settingsWords('aurora.moonboard.logbookImport.inProgress.retrying'),
};

function jobOf(status: MoonBoardImportStatus, queryClient: QueryClient): ServerJob | null {
  if (!status.import) {
    return null;
  }
  const { requestId, status: phase } = status.import;
  // Where the screen offers "Copy everything over" again without asking for the login.
  const canRetry = phase === 'needs-attention' && moonBoardImportStepFor(status, false) === 'ready';
  const subtitle = PHASES[phase];
  return {
    key: requestId,
    title: commonWords('longTasks.logbookImport', { board: boardTypeLabel('moonboard') }),
    ...(subtitle && { subtitle }),
    state: stateOf(status.import, canRetry),
    // Stopping it is unlinking MoonBoard, which also deletes the saved login. That screen asks before it does.
    home: { path: '/moonboard-import' },
    ...(canRetry && {
      retry: {
        start: () => requestMoonBoardImportAgain(queryClient),
        failedWords: settingsWords('aurora.moonboard.logbookImport.errors.failed'),
      },
    }),
  };
}

export const moonboardImportJobs: ServerJobKind = {
  kind: 'moonboard-import',
  // The server says it with the logbook arrival push (`logbook_import_arrived`), which MoonBoard's copy gets too.
  // Nothing says that it failed.
  notifyOnDone: 'failure-only',
  reads: {
    // The server knows the newest request only, so a new one takes the row of the one before away.
    [MOONBOARD_IMPORT_STATUS_QUERY_KEY[0]]: ({ data, queryClient }) => {
      const job = jobOf(data as MoonBoardImportStatus, queryClient);
      return { jobs: job ? [job] : [], covers: () => true };
    },
  },
};
