// Finding the holds in a photo of a Spraywall, one job per photo. Two queries know about it: the wizard's own
// (`spray/use-spray-detection.ts`), and the list of imports on My Boards and Manage (`spray/use-spray-import-progress.ts`).

import type { TaskState, Words } from '@boardsesh/long-tasks';
import type { SprayDetectionView, SprayWallImportProgress, UserBoard } from '@boardsesh/shared-schema';
import type { QueryClient } from '@tanstack/react-query';
import { reportHandledError } from '../../error-reporting';
import { retrySprayDetection } from '../../spray/retry-spray-detection';
import { SPRAY_DETECTION_QUERY_KEY, SPRAY_IMPORT_PROGRESS_QUERY_KEY } from '../../spray/spray-detection-query-keys';
import { sprayImportRoute } from '../../spray/spray-import-progress';
import type { ServerJob, ServerJobKind } from './server-jobs';
import { boardsWords, commonWords } from './server-job-words';

/** What both queries say about one photo. */
type Finding = {
  detectionId: string | null;
  wallUuid: string;
  versionId: string;
  phase: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  queuePosition: number | null;
  retryAt: string | null;
};

type Board = Pick<UserBoard, 'uuid' | 'name' | 'sprayImport'>;
type Wall = { uuid: string; board?: Pick<UserBoard, 'name'>; resetOfWallUuid?: string | null };

/** The wall's name, and the wall it replaces when it is a reset, from whichever list of walls was read. */
function wallFacts(queryClient: QueryClient, wallUuid: string): { name?: string; resetOfWallUuid: string | null } {
  const boards = queryClient
    .getQueriesData<{ myBoards?: { boards?: readonly Board[] } }>({ queryKey: ['myBoards'] })
    .flatMap(([, response]) => response?.myBoards?.boards ?? [])
    .filter(({ uuid }) => uuid === wallUuid);
  const walls = queryClient
    .getQueriesData<readonly Wall[]>({ queryKey: ['mySprayWalls'] })
    .flatMap(([, rows]) => rows ?? [])
    .filter(({ uuid }) => uuid === wallUuid);
  const imports = queryClient
    .getQueriesData<readonly SprayWallImportProgress[]>({ queryKey: SPRAY_IMPORT_PROGRESS_QUERY_KEY })
    .flatMap(([, rows]) => rows ?? [])
    .filter((progress) => progress.wallUuid === wallUuid);
  const replaced = [...imports, ...boards.map(({ sprayImport }) => sprayImport), ...walls];
  return {
    name: [...boards, ...walls.map(({ board }) => board)].find((wall) => wall?.name)?.name,
    resetOfWallUuid: replaced.find((wall) => wall?.resetOfWallUuid)?.resetOfWallUuid ?? null,
  };
}

function stateOf({ detectionId, phase, queuePosition, retryAt }: Finding): TaskState {
  switch (phase) {
    case 'queued': {
      if (retryAt !== null) {
        return { is: 'waiting', reason: 'server' };
      }
      // The server counts this photo too: the first in line has nobody ahead.
      const ahead = (queuePosition ?? 1) - 1;
      return ahead > 0 ? { is: 'waiting', reason: 'ahead-in-line', ahead } : { is: 'queued' };
    }
    case 'running':
      return { is: 'running' };
    case 'done':
      return { is: 'done', result: boardsWords('sprayImport.ready') };
    case 'failed':
      return { is: 'failed', reason: boardsWords('sprayDetection.failed'), isRetryable: detectionId !== null };
    // The photo was replaced or the wall discarded.
    case 'cancelled':
      return { is: 'stopped' };
  }
}

function phaseWords(state: TaskState): Words | undefined {
  if (state.is === 'queued') {
    return boardsWords('sprayDetection.queued');
  }
  return state.is === 'waiting' && state.reason === 'server' ? boardsWords('sprayDetection.retrying') : undefined;
}

function jobOf(finding: Finding, queryClient: QueryClient): ServerJob {
  const { detectionId, wallUuid, versionId } = finding;
  const { name, resetOfWallUuid } = wallFacts(queryClient, wallUuid);
  const { pathname, params } = sprayImportRoute({ wallUuid, versionId, resetOfWallUuid });
  const state = stateOf(finding);
  const subtitle = phaseWords(state);
  const retry = (id: string) => ({
    start: () =>
      retrySprayDetection(queryClient, { id, wallUuid, versionId }).catch((error: unknown) => {
        reportHandledError(error, { tags: { source: 'long-tasks', kind: 'spray-detection' } });
        throw error;
      }),
    failedWords: boardsWords('sprayDetection.connection'),
  });
  return {
    key: `${wallUuid}:${versionId}`,
    title: name ? commonWords('longTasks.findingHoldsOn', { wall: name }) : commonWords('longTasks.findingHolds'),
    ...(subtitle && { subtitle }),
    state,
    home: { path: pathname, params },
    ...(state.is === 'failed' && detectionId !== null && { retry: retry(detectionId) }),
  };
}

function findingOf(progress: SprayWallImportProgress): Finding | null {
  const { stage, versionId } = progress;
  // A draft has a photo at most: nobody asked for its holds, or they are marked by hand.
  if (stage === 'draft' || versionId === null) {
    return null;
  }
  return { ...progress, versionId, phase: stage === 'ready' ? 'done' : stage };
}

export const sprayDetectionJobs: ServerJobKind = {
  kind: 'spray-detection',
  // The server says it with a push and a notice when it is through (`spray_wall_detection_completed`).
  // Nothing says that it failed.
  notifyOnDone: 'failure-only',
  // A list of walls that comes in later has the name.
  alsoFrom: ['myBoards', 'mySprayWalls'],
  reads: {
    [SPRAY_DETECTION_QUERY_KEY[0]]: ({ data, queryClient }) => {
      const { id, wallUuid, versionId, status, queuePosition, retryAt } = data as SprayDetectionView;
      const finding: Finding = {
        detectionId: id,
        wallUuid,
        versionId,
        phase: status === 'pending' ? 'queued' : status,
        queuePosition: queuePosition ?? null,
        retryAt: retryAt ?? null,
      };
      const job = jobOf(finding, queryClient);
      return { jobs: [job], covers: (key) => key === job.key };
    },
    [SPRAY_IMPORT_PROGRESS_QUERY_KEY[0]]: ({ data, queryKey, queryClient }) => {
      const findings = (data as readonly SprayWallImportProgress[]).flatMap((progress) => findingOf(progress) ?? []);
      const askedFor = new Set(queryKey[1] as readonly string[]);
      return {
        jobs: findings.map((finding) => jobOf(finding, queryClient)),
        covers: (key) => askedFor.has(key.split(':')[0] ?? ''),
      };
    },
  },
};
