// Work the server does while the app only watches, as long-running tasks. The engine is the query cache: the hooks that
// own a job's query ask about it and poll it, and this reads what they were told. It asks for nothing itself, so a job
// nobody watches keeps what was last heard. docs/mobile/long-running-tasks.md has the kinds, the states and the ids.

import { hasEnded, type TaskKind, type TaskRecord, type TaskState, type Words } from '@boardsesh/long-tasks';
import type { Query, QueryCache, QueryClient, QueryKey } from '@tanstack/react-query';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { taskTimes } from './task-times';

export type ServerJob = {
  /** Which job of its kind, the same after a restart. The task's id is `<kind>:<key>`. */
  readonly key: string;
  readonly title: Words;
  /** The phase in words. No server says how far a job is, so there is never a percent. */
  readonly subtitle?: Words;
  readonly state: TaskState;
  readonly home: TaskRecord['home'];
  /** Only for a failed job that can start over without the climber typing something. */
  readonly retry?: () => void;
};

/** What one answer of the server says. */
export type ServerRead = {
  readonly jobs: readonly ServerJob[];
  /** Whether the answer is about this job, listed or not. One it covers and doesn't list is gone. */
  readonly covers: (key: string) => boolean;
};

export type ServerAnswer = {
  readonly data: unknown;
  readonly queryKey: QueryKey;
  readonly owner: string;
  readonly queryClient: QueryClient;
};

export type ServerJobKind = {
  readonly kind: TaskKind;
  readonly notifyOnDone: TaskRecord['notifyOnDone'];
  /** The first part of each query key that tells about these jobs, and what its data says. Null when it says nothing. */
  readonly reads: Readonly<Record<string, (answer: ServerAnswer) => ServerRead | null>>;
};

export type ServerJobsIO = { readonly tasks: LongTasks; readonly now: () => number };
const theApp = (): ServerJobsIO => ({ tasks: longTasks, now: Date.now });

const isSameState = (first: TaskState, second: TaskState) => JSON.stringify(first) === JSON.stringify(second);

function recordOf(
  { kind, notifyOnDone }: ServerJobKind,
  { key, title, subtitle, state, home }: ServerJob,
  owner: string,
  before: TaskRecord | undefined,
  now: number,
): TaskRecord {
  return {
    id: `${kind}:${key}`,
    kind,
    owner,
    title,
    ...(subtitle && { subtitle }),
    progress: { type: 'unknown' },
    state,
    tier: { is: 'keeps-going', via: 'server' },
    origin: 'user',
    canStop: false,
    canPause: false,
    confirmStop: false,
    home,
    notifyOnDone,
    ...taskTimes(before, state, now, before === undefined || !isSameState(before.state, state)),
  };
}

/** What all the answers together say. The newest one that covers a job decides. */
function jobsOf(reads: readonly ServerRead[]): ReadonlyMap<string, ServerJob> {
  const jobs = new Map<string, ServerJob>();
  for (const { covers, jobs: listed } of reads) {
    [...jobs.keys()].filter(covers).forEach((key) => jobs.delete(key));
    listed.forEach((job) => jobs.set(job.key, job));
  }
  return jobs;
}

/** Whether what a query holds may have changed. Fetching, failing and being watched are not news. */
const isNews = (event: Parameters<Parameters<QueryCache['subscribe']>[0]>[0]): boolean =>
  event.type === 'removed' ||
  (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'setState'));

export function connectServerJobs(
  queryClient: QueryClient,
  kinds: readonly ServerJobKind[],
  io: ServerJobsIO = theApp(),
): () => void {
  const { tasks, now } = io;
  const cache = queryClient.getQueryCache();
  const kindOfQuery = new Map(kinds.flatMap((kind) => Object.keys(kind.reads).map((root) => [root, kind] as const)));
  let owner = tasks.owner();
  /** When the account before this one left. What was heard until then may be about them. */
  let leftAt = Number.NEGATIVE_INFINITY;

  const readsOf = ({ reads }: ServerJobKind, account: string): readonly ServerRead[] =>
    Object.entries(reads)
      .flatMap(([root, read]) => cache.findAll({ queryKey: [root] }).map((query: Query) => ({ query, read })))
      .filter(({ query }) => query.state.data !== undefined && query.state.dataUpdatedAt > leftAt)
      .sort((first, second) => first.query.state.dataUpdatedAt - second.query.state.dataUpdatedAt)
      .flatMap(
        ({ query, read }) =>
          read({ data: query.state.data, queryKey: query.queryKey, owner: account, queryClient }) ?? [],
      );

  const tell = (kind: ServerJobKind, job: ServerJob, account: string) => {
    const id = `${kind.kind}:${job.key}`;
    const before = tasks.get(id);
    const isOver = hasEnded(job.state);
    // The server keeps what ended for good: a logbook that came in a year ago, a row they cleared. Only a job that was
    // seen at work, or one that left a row behind, has an end to tell.
    if (!before && isOver) {
      return;
    }
    if (job.state.is === 'done' && before && hasEnded(before.state) && before.state.is !== 'done') {
      // It went through after all, on another device or while nobody looked. Nothing needs a look any more.
      tasks.remove(id);
      return;
    }
    const { retry } = job;
    const actions: RowActions = isOver ? { clear: () => tasks.remove(id), ...(retry && { retry }) } : {};
    tasks.upsert(recordOf(kind, job, account, before, now()), actions);
  };

  const look = (kind: ServerJobKind) => {
    const account = tasks.owner();
    if (account === null) {
      return;
    }
    const reads = readsOf(kind, account);
    const jobs = jobsOf(reads);
    const keyOf = (id: string) => id.slice(kind.kind.length + 1);
    const isCovered = (id: string) => reads.some(({ covers }) => covers(keyOf(id)));
    const rows = tasks.ids().filter((id) => tasks.get(id)?.kind === kind.kind);
    if (reads.length > 0) {
      tasks.dropUnclaimed(
        kind.kind,
        rows.filter((id) => jobs.has(keyOf(id)) || !isCovered(id)),
      );
    }
    for (const id of rows) {
      const row = tasks.get(id);
      // A job at work that no answer is left about would stay at work for ever. One that ended keeps its row.
      if (row && !jobs.has(keyOf(id)) && (isCovered(id) || !hasEnded(row.state))) {
        tasks.remove(id);
      }
    }
    jobs.forEach((job) => tell(kind, job, account));
  };

  const lookAtAll = () => kinds.forEach(look);
  const leaveOwner = tasks.subscribeOwner(() => {
    const next = tasks.owner();
    if (owner !== null && next !== owner) {
      leftAt = now();
    }
    owner = next;
    lookAtAll();
  });
  const leaveCache = cache.subscribe((event) => {
    const kind = isNews(event) ? kindOfQuery.get(String(event.query.queryKey[0])) : undefined;
    if (kind) {
      look(kind);
    }
  });
  lookAtAll();
  return () => {
    leaveOwner();
    leaveCache();
  };
}
