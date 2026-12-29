// Getting videos from iCloud as a long-running task: one row per run of the queue (`attempts/cloud-queue.ts`). It is no
// part of an import. An import copies what was picked, and iCloud is inside that copy. This queue gets videos that are
// linked already, on Get all or Get it now, with or without an import. Nothing of it outlives the app, so no row is
// saved (`saved-tasks.ts`). docs/mobile/long-running-tasks.md has the states and the id.

import { AppState } from 'react-native';
import type { Progress, TaskState } from '@boardsesh/long-tasks';
import { subscribeArchive } from '../../attempts/changes';
import { cloudDownloads, type CloudDownloads } from '../../attempts/cloud-downloads';
import { isUnsettled, type CloudItem } from '../../attempts/cloud-queue';
import { currentArchive } from '../../attempts/use-archive';
import { longTasks, type LongTasks, type RowActions } from '../registry';
import { cloudWords } from './cloud-download-words';
import { oneRow } from './one-row';
import { downloadsOfRun, subscribeOwned } from './run-owned-work';

const KIND = 'cloud-download';

type Library = {
  owner: string;
  downloads: Pick<CloudDownloads, 'add' | 'cancel' | 'stopAll' | 'subscribe'> & {
    queue: Pick<CloudDownloads['queue'], 'current' | 'isOpen' | 'subscribe'>;
  };
};

export type CloudDownloadIO = {
  tasks: LongTasks;
  /** The same one until the account changes. */
  library: () => Library | null;
  onLibraryChange: (listener: () => void) => () => void;
  isAway: () => boolean;
  now: () => number;
};

const libraries = new WeakMap<CloudDownloads, Library>();
const theApp = (): CloudDownloadIO => ({
  tasks: longTasks,
  library: () => {
    const archive = currentArchive();
    if (!archive) {
      return null;
    }
    const downloads = cloudDownloads(archive);
    const library = libraries.get(downloads) ?? { owner: archive.owner, downloads };
    libraries.set(downloads, library);
    return library;
  },
  onLibraryChange: subscribeArchive,
  // As `cloud-downloads.ts` has it: only the background holds the queue. Behind Control Centre or a question of the system
  // (`inactive`) it goes on as before. The import goes by another rule.
  isAway: () => AppState.currentState === 'background',
  now: Date.now,
});

type Items = ReadonlyMap<string, CloudItem>;
const idsOf = (items: Items, isOne: (item: CloudItem) => boolean) =>
  [...items].flatMap(([id, item]) => (isOne(item) ? id : []));
const isDone = ({ state }: CloudItem) => state === 'done';
const hasFailed = ({ state }: CloudItem) => state === 'failed';

/** Why none of them moves, when none does. */
function stateOf(items: Items, isAway: boolean): TaskState {
  const open = [...items.values()].filter(isUnsettled);
  const holds = open.map((item) => (item.state === 'waiting' ? item.hold : 'moves'));
  // With nothing left on its way the run is still on, because more is being looked for.
  if (holds.length === 0 || holds.includes('moves')) {
    return { is: 'running' };
  }
  if (!holds.includes(null)) {
    return { is: 'waiting', reason: holds.includes('data') ? 'wifi' : 'signal' };
  }
  // Nothing new starts with the app away. In front, the phone hasn't said yet what it is connected to.
  return isAway ? { is: 'paused', by: 'system' } : { is: 'queued' };
}

function progressOf(items: Items, isOpen: boolean): Progress {
  const fractions = [...items.values()].flatMap((item) => (item.state === 'fetching' ? (item.fraction ?? []) : []));
  if (isOpen) {
    return { type: 'unknown' };
  }
  if (items.size === 1) {
    return fractions.length > 0 ? { type: 'fraction', fraction: fractions[0] } : { type: 'unknown' };
  }
  const inTheAir = fractions.reduce((sum, fraction) => sum + fraction, 0);
  const done = idsOf(items, isDone).length + Math.min(0.99, inTheAir);
  return { type: 'units', done, total: items.size, unit: 'videos' };
}

function failedWords(items: Items) {
  const failed = [...items.values()].filter((item) => item.state === 'failed');
  return failed.some(({ code }) => code === 'full') ? cloudWords('full') : cloudWords('failed', failed.length);
}

/** What moved, and not what was added, put first or only started. */
const progressMark = (items: Items) =>
  JSON.stringify([
    idsOf(items, isDone).length,
    idsOf(items, hasFailed).length,
    [...items].flatMap(([id, item]) =>
      item.state === 'fetching' && item.fraction !== null ? [[id, item.fraction]] : [],
    ),
  ]);

/** The row of a run that is on. `isOpen`: more can still join it, so it has no number. */
export function cloudDownloadFacts(items: Items, isOpen: boolean, isAway: boolean) {
  return {
    kind: KIND,
    title: isOpen ? cloudWords('gettingSome') : cloudWords('started', items.size),
    ...(idsOf(items, hasFailed).length > 0 && { subtitle: failedWords(items) }),
    progress: progressOf(items, isOpen),
    state: stateOf(items, isAway),
    // iOS gives no time in the background for this. What breaks off there goes back in line.
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: true,
    canPause: false,
    // As Cancel in the line over a list. What came in is on the phone.
    confirmStop: false,
    // The list with that line, which also asks about mobile data.
    home: { path: '/my-attempts' },
    // It needs the app open, so nobody is promised a word about it while they are away.
    notifyOnDone: 'never',
  } as const;
}

export function connectCloudDownloads(io: CloudDownloadIO = theApp()): () => void {
  const { tasks } = io;
  const row = oneRow(tasks, io.now);
  let library: Library | null = null;
  let leaveQueue: (() => void)[] = [];
  let isOn = false;
  let runs = 0;
  let runId = '';
  let stillOut: readonly string[] = [];
  let failedIds: readonly string[] = [];

  /** Without a yes to mobile data: on mobile data they wait for Wi-Fi then, or for the question in the list. */
  const retry = () => library?.downloads.add(failedIds);

  const tellEnd = (items: Items) => {
    const record = row.record();
    if (!record) {
      return;
    }
    const { subtitle: _subtitle, ...facts } = record;
    const came = idsOf(items, isDone).length;
    const wasStopped = stillOut.some((id) => !items.has(id));
    failedIds = idsOf(items, hasFailed);
    let state: TaskState;
    let actions: RowActions = { clear: row.drop };
    if (failedIds.length > 0) {
      state = { is: 'failed', reason: failedWords(items), isRetryable: true };
      actions = { ...actions, retry };
    } else if (wasStopped) {
      state = { is: 'stopped' };
    } else if (came > 0) {
      state = { is: 'done', result: cloudWords('finished', came) };
    } else {
      // It looked for videos in iCloud, and they were all on the phone.
      row.drop();
      return;
    }
    const isCounted = state.is !== 'stopped';
    const progress: Progress = { type: 'units', done: came, total: items.size, unit: 'videos' };
    const title = cloudWords('started', items.size);
    row.tell({ ...facts, state, canStop: false, ...(isCounted && { title, progress }) }, 'over', actions);
  };

  const look = () => {
    if (!library) {
      return;
    }
    const { owner, downloads } = library;
    const { queue } = downloads;
    // What an import gets is in that import's row (`import-run.ts`), and only the rest is left for this one.
    const ofRun = downloadsOfRun();
    const items = new Map([...queue.current().items].filter(([id]) => !ofRun.has(id)));
    // From one snapshot. The queue also tells while it is still changing things.
    const areMoving = [...items.values()].some(isUnsettled);
    // Nobody says for whom the queue is open. While an import is at work, it is for that one until others move too.
    const isOpen = queue.isOpen() && (ofRun.size === 0 || areMoving);
    if (!isOpen && !areMoving) {
      if (isOn) {
        isOn = false;
        if (stillOut.some((id) => ofRun.has(id))) {
          row.drop();
        } else {
          tellEnd(items);
        }
      }
      return;
    }
    if (!isOn) {
      isOn = true;
      // Trying again is the same task, here or from the list.
      const isAgain = row.record()?.state.is === 'failed' && failedIds.some((id) => items.has(id));
      if (!isAgain) {
        runs += 1;
        runId = `${KIND}:${io.now()}-${runs}`;
      }
    }
    stillOut = idsOf(items, isUnsettled);
    const facts = cloudDownloadFacts(items, isOpen, io.isAway());
    // Stop is for this row. What an import still gets goes on.
    const stop = () => (downloadsOfRun().size === 0 ? downloads.stopAll() : downloads.cancel(...stillOut));
    row.tell({ ...facts, id: runId, owner }, progressMark(items), { stop });
  };

  const follow = () => {
    const nextLibrary = io.library();
    if (nextLibrary === library) {
      return;
    }
    leaveQueue.forEach((stopHearing) => stopHearing());
    // The queue goes with its account, and what it had goes with it.
    row.drop();
    isOn = false;
    library = nextLibrary;
    leaveQueue = library ? [library.downloads.queue.subscribe(look), library.downloads.subscribe(look)] : [];
    look();
  };
  follow();
  const leave = [row.leave, io.onLibraryChange(follow), subscribeOwned(look), tasks.subscribeOwner(look)];
  return () => [...leave, ...leaveQueue].forEach((stopHearing) => stopHearing());
}
