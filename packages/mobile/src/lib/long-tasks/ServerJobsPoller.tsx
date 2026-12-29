import type { LogbookImportStatus } from '@boardsesh/graphql/operations';
import { hasEnded } from '@boardsesh/long-tasks';
import type { BoardName } from '@boardsesh/shared-schema';
import { focusManager, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore } from 'react';
import { captureAuthCredentialGeneration, subscribeAuthCredentialGenerationChanges } from '../auth-store';
import { USER_DATA_EXPORT_QUERY_KEY, userDataExportQueryKey } from '../graphql/hooks/user-data-export-query-keys';
import { useLogbookImportOnboardingEnabled } from '../logbook-import/logbook-import-flag';
import { LOGBOOK_IMPORTS_QUERY_KEY } from '../logbook-import/logbook-import-query-keys';
import { isLogbookImportUnderWay, LOGBOOK_IMPORTS_POLL_MS } from '../logbook-import/logbook-import-state';
import { fetchLogbookImports } from '../logbook-import/use-logbook-imports';
import { fetchSprayImportProgress, SPRAY_IMPORT_PROGRESS_POLL_MS } from '../spray/fetch-spray-import-progress';
import { SPRAY_DETECTION_QUERY_KEY, SPRAY_IMPORT_PROGRESS_QUERY_KEY } from '../spray/spray-detection-query-keys';
import { fetchUserDataExport, USER_DATA_EXPORT_POLL_MS } from '../user-data-export-status';
import { useTask, useTaskIds } from './hooks';
import { isLongTasksOn } from './long-tasks-flag';
import { longTasks } from './registry';

/** How often to ask about a job that nothing changed about for `SLOW_AFTER_MS`, or when the last question failed. */
export const SLOW_POLL_MS = 30_000;
export const SLOW_AFTER_MS = 5 * 60_000;

const isAppFocused = () => focusManager.isFocused();
const subscribeToFocus = (onChange: () => void) => focusManager.subscribe(onChange);

/** Marks what is asked for here, to tell it from what a screen asks for. */
const OURS = { isServerJobsPoller: true };

/**
 * Whether an open screen asks about the job itself, and how to read that anew. One that is closed or covered has its
 * query switched off.
 */
function useIsPolledByScreen(isAboutTheJob: (queryKey: QueryKey) => boolean): [boolean, () => boolean] {
  const cache = useQueryClient().getQueryCache();
  const read = () =>
    cache
      .findAll({ predicate: ({ queryKey }) => isAboutTheJob(queryKey) })
      .some(({ observers }) =>
        observers.some((observer) => observer.options.meta !== OURS && observer.getCurrentResult().isEnabled),
      );
  const subscribe = useCallback((onChange: () => void) => cache.subscribe(onChange), [cache]);
  return [useSyncExternalStore(subscribe, read, read), read];
}

type Poll<Answer> = {
  readonly queryKey: QueryKey;
  readonly queryFn: () => Promise<Answer>;
  readonly everyMs: number;
  readonly isAboutTheJob: (queryKey: QueryKey) => boolean;
  /** When the job last changed. Without it the pace stays the same. */
  readonly changedAt?: () => number;
  /** For an answer about several jobs. */
  readonly isAtWork?: (answer: Answer | undefined) => boolean;
};

/** Asks for as long as the job is at work, the app is in front and no screen does it. */
function usePoll<Answer>({ queryKey, queryFn, everyMs, isAboutTheJob, changedAt, isAtWork }: Poll<Answer>): void {
  const isFocused = useSyncExternalStore(subscribeToFocus, isAppFocused, isAppFocused);
  const [isPolledByScreen, readAgain] = useIsPolledByScreen(isAboutTheJob);
  const mayAsk = isFocused && !isPolledByScreen;
  useQuery({
    queryKey,
    queryFn,
    enabled: ({ state }) =>
      // Read again: a screen that opened in the same moment wasn't there yet when this was drawn.
      mayAsk && (isAtWork?.(state.data) ?? true) && !readAgain(),
    networkMode: 'online',
    retry: false,
    staleTime: everyMs,
    // The newest answer decides. This one must not leave the cache before the older one of a screen does.
    gcTime: Infinity,
    refetchInterval: ({ state }) => {
      const isStuck = changedAt !== undefined && Date.now() - changedAt() >= SLOW_AFTER_MS;
      return state.status === 'error' || isStuck ? Math.max(everyMs, SLOW_POLL_MS) : everyMs;
    },
    refetchIntervalInBackground: false,
    meta: OURS,
    // The adapter reads the cache, so an answer has nothing to draw here.
    notifyOnChangeProps: [],
  });
}

/** One of its kind and at work. `job` is the part of its id after the kind. */
type JobProps = { readonly taskId: string; readonly job: string; readonly owner: string };

const lastChange = (taskId: string) => () => longTasks.get(taskId)?.updatedAt ?? 0;

function DataExportPoll({ taskId, job, owner }: JobProps) {
  const generation = useSyncExternalStore(
    subscribeAuthCredentialGenerationChanges,
    captureAuthCredentialGeneration,
    captureAuthCredentialGeneration,
  );
  const [board, period = null] = job.split(':');
  const boardType = board as BoardName;
  usePoll({
    queryKey: userDataExportQueryKey(owner, generation, boardType, period),
    queryFn: () => fetchUserDataExport(generation, boardType, period),
    everyMs: USER_DATA_EXPORT_POLL_MS,
    isAboutTheJob: ([root, , , asked]) => root === USER_DATA_EXPORT_QUERY_KEY[0] && asked === boardType,
    changedAt: lastChange(taskId),
  });
  return null;
}

/**
 * Asks what My Boards asks, not what the wizard does: when that one hears of no job it starts one, and this may only
 * ever read.
 */
function SprayDetectionPoll({ taskId, job }: JobProps) {
  const [wallUuid = ''] = job.split(':');
  usePoll({
    queryKey: [...SPRAY_IMPORT_PROGRESS_QUERY_KEY, [wallUuid]],
    queryFn: () => fetchSprayImportProgress([wallUuid]),
    everyMs: SPRAY_IMPORT_PROGRESS_POLL_MS,
    isAboutTheJob: ([root, asked]) =>
      (root === SPRAY_DETECTION_QUERY_KEY[0] && asked === wallUuid) ||
      (root === SPRAY_IMPORT_PROGRESS_QUERY_KEY[0] && Array.isArray(asked) && asked.includes(wallUuid)),
    changedAt: lastChange(taskId),
  });
  return null;
}

/** One answer has every board, so this is there once. */
function LogbookImportsPoll() {
  usePoll<LogbookImportStatus[]>({
    queryKey: LOGBOOK_IMPORTS_QUERY_KEY,
    queryFn: fetchLogbookImports,
    everyMs: LOGBOOK_IMPORTS_POLL_MS,
    isAboutTheJob: ([root]) => root === LOGBOOK_IMPORTS_QUERY_KEY[0],
    isAtWork: (rows) => rows?.some(isLogbookImportUnderWay) ?? false,
  });
  return null;
}

const POLLS = { 'data-export': DataExportPoll, 'spray-detection': SprayDetectionPoll };

function JobPoll({ taskId }: { readonly taskId: string }) {
  const task = useTask(taskId);
  if (!task || task.owner === null || hasEnded(task.state)) {
    return null;
  }
  const { kind, owner } = task;
  if (kind !== 'data-export' && kind !== 'spray-detection') {
    return null;
  }
  const KindPoll = POLLS[kind];
  return <KindPoll taskId={taskId} job={taskId.slice(kind.length + 1)} owner={owner} />;
}

function JobPolls() {
  const taskIds = useTaskIds();
  const mayAskForImports = useLogbookImportOnboardingEnabled();
  return (
    <>
      {mayAskForImports && taskIds.some((id) => id.startsWith('logbook-import:')) ? <LogbookImportsPoll /> : null}
      {taskIds.map((taskId) => (
        <JobPoll key={taskId} taskId={taskId} />
      ))}
    </>
  );
}

/**
 * Follows the jobs on the server once their screens are closed, so that a row moves on and a finished export is told
 * about. MoonBoard's copy has a poller of its own (`MoonBoardImportStatusPoller`). With `long-tasks` off this asks for
 * nothing, and those jobs are followed by their screens alone.
 */
export function ServerJobsPoller() {
  return isLongTasksOn() ? <JobPolls /> : null;
}
