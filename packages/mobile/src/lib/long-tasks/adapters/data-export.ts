// Getting the climber's data ready to download, one job per board and week. Asked about by the export screen only
// (`graphql/hooks/use-user-data-export.ts`).

import { boardTypeLabel } from '@boardsesh/board-constants';
import type { TaskState, Words } from '@boardsesh/long-tasks';
import type { UserDataExportStatus } from '@boardsesh/shared-schema';
import { USER_DATA_EXPORT_QUERY_KEY } from '../../graphql/hooks/user-data-export-query-keys';
import type { ServerJob, ServerJobKind } from './server-jobs';
import { commonWords, settingsWords } from './server-job-words';

/** A Spraywall has the same name in every language (docs/i18n). */
const boardName = (boardType: string) => (boardType === 'spray' ? 'Spraywall' : boardTypeLabel(boardType));

function failedWords({ errorCode }: UserDataExportStatus): Words {
  switch (errorCode) {
    case 'EXPORT_ARCHIVE_INVALID':
      return settingsWords('export.archiveInvalid');
    case 'EXPORT_TOO_LARGE':
      return settingsWords('export.tooLarge');
    default:
      return settingsWords('export.failed');
  }
}

function stateOf(status: UserDataExportStatus): TaskState | null {
  switch (status.status) {
    case 'generating':
      return { is: 'running' };
    case 'ready':
      return { is: 'done', result: settingsWords('export.ready') };
    // Try again is on its screen only: that checks what this phone still has to send first, and the server's wait.
    case 'failed':
      return { is: 'failed', reason: failedWords(status), isRetryable: false };
    default:
      return null;
  }
}

function jobOf(status: UserDataExportStatus): ServerJob | null {
  const { boardType, period } = status;
  const state = stateOf(status);
  return (
    state && {
      key: `${boardType}:${period}`,
      title: commonWords('longTasks.dataExport', { board: boardName(boardType) }),
      state,
      home: { path: '/settings/export' },
    }
  );
}

export const dataExportJobs: ServerJobKind = {
  kind: 'data-export',
  // Nothing tells the climber that the file is ready: no push, no email, no notice.
  notifyOnDone: 'when-away',
  reads: {
    [USER_DATA_EXPORT_QUERY_KEY[0]]: ({ data, queryKey, owner }) => {
      const [, userId, , boardType] = queryKey;
      if (userId !== owner) {
        return null;
      }
      const job = jobOf(data as UserDataExportStatus);
      return { jobs: job ? [job] : [], covers: (key) => key.startsWith(`${String(boardType)}:`) };
    },
  },
};
