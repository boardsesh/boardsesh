import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { connectBoardDownloads } from './adapters/board-download';
import { connectCloudDownloads } from './adapters/cloud-download';
import { dataExportJobs } from './adapters/data-export';
import { connectEndingScan } from './adapters/ending-scan';
import { connectImportRun } from './adapters/import-run';
import { connectImportNotices } from './adapters/import-run-notices';
import { logbookImportJobs } from './adapters/logbook-import';
import { moonboardImportJobs } from './adapters/moonboard-import';
import { connectServerJobs } from './adapters/server-jobs';
import { sprayDetectionJobs } from './adapters/spray-detection';
import { connectVideoImport } from './adapters/video-import';
import { connectVideoPosts } from './adapters/video-post';
import { ServerJobsPoller } from './ServerJobsPoller';

const SERVER_JOBS = [logbookImportJobs, moonboardImportJobs, sprayDetectionJobs, dataExportJobs];

/**
 * Connects the engines to the task registry for as long as the app runs. Also with the `long-tasks` flag off: the rows
 * are in memory then, nothing shows them and nothing is saved. So a launch with it on has no other code path, but for
 * the poller, which asks the server for something and so stays out.
 */
export function LongTaskAdapters() {
  const queryClient = useQueryClient();
  const { t } = useTranslation('video');
  const say = useRef(t);
  say.current = t;
  useEffect(() => {
    const leave = [
      connectVideoPosts(),
      // Before the rows it speaks for, so that none of them shows first.
      connectImportRun(),
      connectImportNotices(() => say.current),
      connectEndingScan(),
      connectBoardDownloads(),
      connectVideoImport(),
      connectCloudDownloads(),
      connectServerJobs(queryClient, SERVER_JOBS),
    ];
    return () => leave.forEach((disconnect) => disconnect());
  }, [queryClient]);
  return <ServerJobsPoller />;
}
