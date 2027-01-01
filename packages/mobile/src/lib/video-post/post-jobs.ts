// Sends that the climber said yes to and that are not in the upload queue yet: each one still has to be cropped or
// made smaller, checked once more, and logged. That belongs to no screen, so the one with Post on it can close.
// What they are is written down for as long as they are in here (`post-markers.ts`). Closed in the meantime, the app
// goes on with the ones from the climber's own archive, and says of the others that they didn't go up.

import type { PostEngineIO } from './post-engine-io';
import { parseMarkers, type PostMarker, type SavedSend } from './post-markers';
import type { PostView } from './post-views';

/** Why it is not in the queue, for the climber. */
export type JobProblem = { words: string; canTryAgain: boolean };

export type JobRun = {
  id: string;
  signal: AbortSignal;
  /** Something in `saved` changed that has to be known after a restart. */
  keep: () => void;
};

export type PostJob = Pick<PostView, 'climb' | 'logUuid' | 'edit' | 'clipMs' | 'bytes' | 'uri'> & {
  /** Puts it in the queue under this id. Resolves with null once it is there, or once it was stopped. */
  run: (go: JobRun) => Promise<JobProblem | null>;
  /** Lets go of its file. Once, when nothing reads it any more. */
  dispose: () => void;
  /** What it takes to go on after a restart. Null for one that can't. */
  saved: () => SavedSend | null;
  /** The saved video it is made of. Missing for one that was picked for the post. */
  attemptId?: string;
  /** Something went wrong before it could start. It waits for the climber to see that. */
  problem?: JobProblem;
};

type JobsIO = {
  makeId: () => string;
  report: (error: unknown) => void;
  storage: Pick<PostEngineIO['storage'], 'read' | 'write' | 'remove'>;
  /** The upload queue has it, under this id or the one it got after that. */
  isQueued: (id: string) => boolean;
  /** Has the upload queue forget this one when the app was closed before its own copy was done. */
  dropUncopied: (id: string) => void;
  /** Another number once the session of now is over. */
  session: () => number;
};

type Entry = {
  /** Null for one from before the app was closed, until something here can go on with it. */
  job: PostJob | null;
  view: PostView;
  stop: AbortController | null;
  /** The one its job was made in, which can post in no other. */
  session: number | null;
  send: SavedSend | null;
  isLeftover: boolean;
};

/** One from before the app was closed. */
export type Leftover = Pick<PostView, 'id' | 'edit'> & {
  send: SavedSend;
  /** Nobody goes on with it yet. */
  isWaiting: boolean;
  isPreparing: boolean;
};

const PREPARING = { kind: 'preparing' } as const;
const failed = ({ words, canTryAgain }: JobProblem) =>
  ({ kind: 'failed', reason: 'not-queued', words, canTryAgain }) as const;
/** Its file went with the app. The words for that are where all the others are. */
const CANT_GO_ON: JobProblem = { words: '', canTryAgain: false };
const NOT_NOW: JobProblem = { words: '', canTryAgain: true };

const problemOf = ({ view: { status } }: Entry): JobProblem | null =>
  status.kind === 'failed' && status.reason === 'not-queued'
    ? { words: status.words, canTryAgain: status.canTryAgain }
    : null;

const markerOf = (entry: Entry): PostMarker & { wifiSend?: SavedSend } => {
  const { id, climb, logUuid, edit, clipMs, bytes } = entry.view;
  // Older apps know that a null send cannot be resumed. They keep it visible as a failed post.
  const source = entry.send?.waitForWifi ? { send: null, wifiSend: entry.send } : { send: entry.send };
  const status = entry.view.status;
  const needsConfirmation = status.kind === 'failed' && status.reason === 'public-confirmation';
  return {
    version: 1,
    id,
    climb,
    logUuid,
    edit,
    clipMs,
    bytes,
    problem: problemOf(entry),
    ...(needsConfirmation && { needsConfirmation: true }),
    ...source,
  };
};

function entryOf({ problem, send, ...marker }: PostMarker): Entry {
  const { id, climb, logUuid, edit, clipMs, bytes } = marker;
  const wrong = send ? problem : CANT_GO_ON;
  const prior = wrong ? failed(wrong) : PREPARING;
  const status = marker.needsConfirmation
    ? ({ kind: 'failed', reason: 'public-confirmation', canTryAgain: false } as const)
    : prior;
  const view = { id, climb, logUuid, edit, clipMs, bytes, uri: '', isCut: false, percent: 0, status };
  return { job: null, view, stop: null, session: null, send, isLeftover: true };
}

export type PostJobs = {
  /** All of them at once. They are done one after the other, in this order. */
  add: (jobs: readonly PostJob[]) => void;
  /** Null when it is not in here, or can't be tried again. */
  tryAgain: (id: string) => string | null;
  discard: (id: string) => void;
  /**
   * The signed-in account, or null. Another one drops what the one before it was posting. That stays written down for
   * when a session only ran out: `stop` is for a sign-out.
   */
  setOwner: (owner: string | null) => void;
  /** Puts back what this account was posting when the app was closed. After the queue has read its own list. */
  wake: () => void;
  /** The ones of `wake` that can go on. The same list for as long as nothing changed. */
  leftovers: () => readonly Leftover[];
  /** Goes on with one of those. Once: a second job for it changes nothing. */
  resume: (id: string, job: PostJob) => void;
  /** There was no going on with the ones that still wait. They can try again themselves. */
  giveUp: () => void;
  /** Takes all of them back, for good. */
  stop: () => void;
  /** One of them is about this saved video and is made ready, or waits for its turn. */
  isPosting: (attemptId: string) => boolean;
  /** The same list for as long as nothing in it changed. */
  views: () => readonly PostView[];
  subscribe: (listener: () => void) => () => void;
};

const NO_LEFTOVERS: readonly Leftover[] = [];

export function createPostJobs({ makeId, report, storage, isQueued, dropUncopied, session }: JobsIO): PostJobs {
  const listeners = new Set<() => void>();
  let entries: readonly Entry[] = [];
  let views: readonly PostView[] = [];
  let leftovers = NO_LEFTOVERS;
  let owner: string | null = null;
  let isAwake = false;
  /** One at a time, because cutting a video takes all that the phone has. */
  let running: PostJob | null = null;

  const write = () => {
    if (owner === null) {
      return;
    }
    if (entries.length > 0) {
      storage.write(owner, JSON.stringify(entries.map(markerOf)));
    } else {
      storage.remove(owner);
    }
  };
  const set = (next: readonly Entry[]) => {
    entries = next;
    views = next.map(({ view }) => view);
    const left = next.flatMap(({ isLeftover, send, job, view: { id, edit, status } }) =>
      isLeftover && send ? [{ id, edit, send, isWaiting: job === null, isPreparing: status.kind === 'preparing' }] : [],
    );
    leftovers = left.length > 0 ? left : NO_LEFTOVERS;
    write();
    listeners.forEach((listener) => listener());
  };
  const patch = (is: (entry: Entry) => boolean, change: Partial<Entry>) =>
    set(entries.map((entry) => (is(entry) ? { ...entry, ...change } : entry)));
  const drop = (gone: (entry: Entry) => boolean) => {
    const dropped = entries.filter(gone);
    if (dropped.length === 0) {
      return;
    }
    set(entries.filter((entry) => !gone(entry)));
    for (const { job, stop } of dropped) {
      if (job !== null && job === running) {
        // It still reads its file. `start` lets go of that once it has stopped.
        stop?.abort();
      } else {
        job?.dispose();
      }
    }
  };

  const start = async (job: PostJob, { view, session: madeIn }: Entry) => {
    const { id } = view;
    // The same id can be back in here by the time this one has stopped, as another job.
    const isIt = (entry: Entry) => entry.job === job;
    const stop = new AbortController();
    running = job;
    entries = entries.map((entry) => (isIt(entry) ? { ...entry, stop } : entry));
    let problem: JobProblem | null;
    try {
      const keep = () => patch(isIt, { send: job.saved() });
      problem = isQueued(id) ? null : await job.run({ id, signal: stop.signal, keep });
    } catch (error) {
      report(error);
      problem = NOT_NOW;
    }
    running = null;
    // The session ran out under it. That says nothing about the video, so it waits for the next one to go on with it.
    const isCutShort = !stop.signal.aborted && session() !== madeIn && !isQueued(id);
    const send = isCutShort ? job.saved() : null;
    if (send) {
      const waiting = { ...view, status: PREPARING };
      patch(isIt, { job: null, view: waiting, stop: null, session: null, send, isLeftover: true });
      job.dispose();
    } else if (problem && !stop.signal.aborted) {
      patch(isIt, { view: { ...view, status: failed(problem) }, stop: null });
    } else {
      if (entries.some(isIt)) {
        set(entries.filter((entry) => !isIt(entry)));
      }
      job.dispose();
    }
    pump();
  };

  function pump(): void {
    const next = running === null && entries.find(({ job, view }) => job && view.status.kind === 'preparing');
    if (next && next.job) {
      void start(next.job, next);
    }
  }

  return {
    add(jobs) {
      const added = jobs.map((job): Entry => {
        const { climb, logUuid, edit, clipMs, bytes, uri, problem } = job;
        const status = problem ? failed(problem) : PREPARING;
        const view = { id: makeId(), climb, logUuid, edit, clipMs, bytes, uri, isCut: false, percent: 0, status };
        return { job, view, stop: null, session: session(), send: job.saved(), isLeftover: false };
      });
      set([...entries, ...added]);
      pump();
    },
    tryAgain(id) {
      const entry = entries.find(({ view }) => view.id === id);
      if (entry?.view.status.kind !== 'failed' || !entry.view.status.canTryAgain) {
        return null;
      }
      patch(({ view }) => view.id === id, { view: { ...entry.view, status: PREPARING } });
      pump();
      return id;
    },
    discard: (id) => drop(({ view }) => view.id === id),
    setOwner(next) {
      if (next === owner) {
        return;
      }
      const isAnother = owner !== null;
      owner = null;
      isAwake = false;
      if (isAnother) {
        drop(() => true);
      }
      owner = next;
    },
    wake() {
      if (owner === null || isAwake) {
        return;
      }
      isAwake = true;
      const left = parseMarkers(storage.read(owner));
      if (left.length > 0) {
        // Closed while the queue copied one, there is nothing left of it there, and here it can be made again.
        left.filter(({ send }) => send).forEach(({ id }) => dropUncopied(id));
        // The app can be closed after the queue took one and before it was crossed off here.
        set([...entries, ...left.filter(({ id }) => !isQueued(id)).map(entryOf)]);
      }
    },
    leftovers: () => leftovers,
    resume(id, job) {
      const entry = entries.find(({ view }) => view.id === id);
      if (entry?.isLeftover && entry.job === null) {
        patch((each) => each === entry, { job, session: session(), view: { ...entry.view, uri: job.uri } });
        pump();
      }
    },
    giveUp() {
      const isStuck = ({ job, view }: Entry) => job === null && view.status.kind === 'preparing';
      if (entries.some(isStuck)) {
        set(
          entries.map((entry) =>
            isStuck(entry) ? { ...entry, view: { ...entry.view, status: failed(NOT_NOW) } } : entry,
          ),
        );
      }
    },
    stop: () => drop(() => true),
    isPosting: (attemptId) =>
      entries.some(
        ({ job, send, view }) => view.status.kind === 'preparing' && (job?.attemptId ?? send?.attempt.id) === attemptId,
      ),
    views: () => views,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
