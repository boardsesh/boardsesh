// Work the server does while the app only watches, as long-running tasks. The engine is the query cache: the hooks that
// own a job's query ask about it and poll it, and this reads what they were told. It asks for nothing itself. With those
// screens closed, `../ServerJobsPoller.tsx` asks on. docs/mobile/long-running-tasks.md has the kinds, the states and the ids.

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
  readonly retry?: { readonly start: () => Promise<void>; readonly failedWords: Words };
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
  /** The first part of the other query keys that a title or a home comes from. */
  readonly alsoFrom?: readonly string[];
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

type CacheEvent = Parameters<Parameters<QueryCache['subscribe']>[0]>[0];

/**
 * Which answers are about the account that is here now. The keys of most queries don't name one, the cache is emptied a
 * moment after the account changes, and what was asked for the one before can still come in after that.
 */
function createAnswerAges() {
  /** Goes up each time an account leaves. */
  let age = 0;
  const askedIn = new WeakMap<Query, number>();
  const heardIn = new WeakMap<Query, { age: number; dataUpdatedAt: number }>();
  return {
    accountLeft: () => {
      age += 1;
    },
    follow: (event: CacheEvent) => {
      if (event.type !== 'updated') {
        return;
      }
      const { action, query } = event;
      const { dataUpdatedAt } = query.state;
      if (action.type === 'fetch') {
        askedIn.set(query, age);
      } else if (action.type === 'success') {
        heardIn.set(query, { age: action.manual ? age : (askedIn.get(query) ?? 0), dataUpdatedAt });
      } else if (action.type === 'setState' && heardIn.get(query)?.dataUpdatedAt !== dataUpdatedAt) {
        // Not for a cancelled request, which puts the answer from before it back.
        heardIn.set(query, { age, dataUpdatedAt });
      }
    },
    /** One this never heard of was there first. */
    isCurrent: (query: Query) => (heardIn.get(query)?.age ?? 0) === age,
  };
}

/** Whether what a query holds may have changed. Fetching, failing and being watched are not news. */
const isNews = (event: CacheEvent): boolean =>
  event.type === 'removed' ||
  (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'setState'));

export function connectServerJobs(
  queryClient: QueryClient,
  kinds: readonly ServerJobKind[],
  io: ServerJobsIO = theApp(),
): () => void {
  const { tasks, now } = io;
  const cache = queryClient.getQueryCache();
  const kindOfQuery = new Map(
    kinds.flatMap((kind) =>
      [...Object.keys(kind.reads), ...(kind.alsoFrom ?? [])].map((root) => [root, kind] as const),
    ),
  );
  const ages = createAnswerAges();
  let owner = tasks.owner();
  /** Failed rows whose Try again didn't get through, and the words for that. */
  const refusals = new Map<string, Words>();

  const readsOf = ({ reads }: ServerJobKind, account: string): readonly ServerRead[] =>
    Object.entries(reads)
      .flatMap(([root, read]) => cache.findAll({ queryKey: [root] }).map((query: Query) => ({ query, read })))
      .filter(({ query }) => query.state.data !== undefined && ages.isCurrent(query))
      .sort((first, second) => first.query.state.dataUpdatedAt - second.query.state.dataUpdatedAt)
      .flatMap(
        ({ query, read }) =>
          read({ data: query.state.data, queryKey: query.queryKey, owner: account, queryClient }) ?? [],
      );

  /** The server still says what it said, so the row has to say that the press did nothing. */
  const refuse = (id: string, account: string, reason: Words) => {
    const row = tasks.get(id);
    if (row?.owner === account && row.state.is === 'failed') {
      refusals.set(id, reason);
      // This try ended now. A new `updatedAt` alone is no change to the registry, and a second press has to be one.
      const at = now();
      tasks.upsert({ ...row, state: { ...row.state, reason }, updatedAt: at, endedAt: at });
    }
  };

  const tell = (kind: ServerJobKind, heard: ServerJob, account: string) => {
    const id = `${kind.kind}:${heard.key}`;
    const before = tasks.get(id);
    if (!before || heard.state.is !== 'failed') {
      refusals.delete(id);
    }
    const refusal = refusals.get(id);
    const job: ServerJob =
      refusal && heard.state.is === 'failed' ? { ...heard, state: { ...heard.state, reason: refusal } } : heard;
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
    const again =
      ({ start, failedWords }: NonNullable<typeof retry>) =>
      () =>
        void start().catch(() => refuse(id, account, failedWords));
    const actions: RowActions = isOver ? { clear: () => tasks.remove(id), ...(retry && { retry: again(retry) }) } : {};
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
      ages.accountLeft();
    }
    owner = next;
    lookAtAll();
  });
  const leaveCache = cache.subscribe((event) => {
    ages.follow(event);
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
