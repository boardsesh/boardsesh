// Making boards available offline, one row per board. It reads what the sync says (`offline/download-lifecycle.ts` for
// which downloads there are, `sync/download-activity-store.ts` for how far each is) and decides nothing.
// docs/mobile/long-running-tasks.md has the states and the id.

import { haltedState, type TaskState } from '@boardsesh/long-tasks';
import { isWaitingForForeground, onTeardown } from '@boardsesh/offline-sync';
import { getDatabaseHandle } from '../../../db';
import { isWaitingForWifi, subscribeWaitingForWifi, wakeDownloads } from '../../../offline/automatic-download-network';
import { isAppAway, onAppAway } from '../../../offline/background-hold';
import { getPendingUserStartedDownloads, markUserStartedDownload } from '../../../offline/download-keep-awake-store';
import {
  getDownloadLifecycleOwner,
  getDownloadRequests,
  subscribeDownloadLifecycle,
  type DownloadRequest,
} from '../../../offline/download-lifecycle';
import { isDownloadRemovalPending } from '../../../offline/download-removal';
import { offlineBoardName } from '../../../offline/offline-board-name';
import { turnOffOfflineBoard } from '../../../offline/turn-off-offline-board';
import { getOfflineBoards, getSetting, parseOfflineBoardKey, subscribeSettings } from '../../../settings';
import {
  getDownloadActivity,
  getScopeDownloadActivity,
  subscribeDownloadActivity,
  subscribeDownloadTicks,
  type DownloadActivity,
} from '../../../sync/download-activity-store';
import { downloadWork } from '../../background-work/shared-work';
import { getConnectivitySnapshot, subscribeConnectivity } from '../../connectivity/connectivity-store';
import { halts } from '../background/halts';
import { isLongTasksOn } from '../long-tasks-flag';
import { longTasks, type LongTasks } from '../registry';
import {
  DOWNLOAD_KIND,
  downloadRecord,
  downloadState,
  downloadTaskId,
  endedDownload,
  scopeKeyOf,
} from './board-download-record';
import { downloadTitle } from './board-download-words';

type Subscribe = (listener: () => void) => () => void;

export type BoardDownloadIO = {
  tasks: LongTasks;
  /** Whose downloads the engine has. Null until the account owns the local database. */
  owner: () => string | null;
  requests: () => readonly DownloadRequest[];
  /** Hears each request as it changes, its end included, and null when all of them are to be read again. */
  subscribeRequests: (listener: (request: DownloadRequest | null) => void) => () => void;
  activity: (scopeKey: string) => DownloadActivity | null;
  /** The board being worked on, if any. */
  activeScope: () => string | null;
  /** The downloads a person started and that aren't finished. */
  startedByUser: () => readonly string[];
  isEnabled: (scopeKey: string) => boolean;
  /** Its files and rows are being deleted. */
  isBeingRemoved: (request: DownloadRequest) => boolean;
  nameOf: (scopeKey: string) => string | null;
  waitsForWifi: (scopeKey: string) => boolean;
  isOffline: () => boolean;
  /** The system runs the app for downloads, or was asked to a moment ago. */
  isKeptRunning: () => boolean;
  /** Not kept running with the climber away, or at a step that needs the app: what a download that would go on becomes. */
  halt: (scopeKey: string) => TaskState | null;
  /** Everything else that can change what a row says. */
  subscribe: readonly Subscribe[];
  stop: (scopeKey: string) => void;
  retry: (scopeKey: string) => void;
  now: () => number;
};

const isKeptRunning = () => downloadWork.isOnCard() || downloadWork.isBeginning();

const theApp = (): BoardDownloadIO => ({
  tasks: longTasks,
  owner: getDownloadLifecycleOwner,
  requests: getDownloadRequests,
  subscribeRequests: subscribeDownloadLifecycle,
  activity: getScopeDownloadActivity,
  activeScope: () => {
    const current = getDownloadActivity();
    return current?.status === 'active' ? current.progress.scopeKey : null;
  },
  startedByUser: getPendingUserStartedDownloads,
  isEnabled: (scopeKey) => getSetting('syncEnabledBoards').includes(scopeKey),
  isBeingRemoved: ({ requestId }) => isDownloadRemovalPending(requestId),
  nameOf: (scopeKey) => offlineBoardName(scopeKey, getOfflineBoards()),
  waitsForWifi: isWaitingForWifi,
  isOffline: () => {
    const { effectiveOffline, deviceReachability } = getConnectivitySnapshot();
    return effectiveOffline || deviceReachability === 'unreachable';
  },
  isKeptRunning,
  // Never asked, or told no, is up to the system too.
  halt: (scopeKey) => {
    // Its next step needs the app in front, whatever keeps the app running.
    if (isWaitingForForeground(scopeKey)) {
      return { is: 'waiting', reason: 'app-open' };
    }
    return isLongTasksOn() && isAppAway() && !isKeptRunning() ? haltedState(halts.of(DOWNLOAD_KIND) ?? 'system') : null;
  },
  subscribe: [
    (listener) => (isLongTasksOn() ? subscribeDownloadTicks : subscribeDownloadActivity)(listener),
    // The sync lets go of a board by itself when its next step needs the app in front.
    onTeardown,
    subscribeWaitingForWifi,
    subscribeConnectivity,
    onAppAway,
    downloadWork.onCardChange,
    halts.subscribe,
    (listener) =>
      subscribeSettings((change) => {
        if (change.kind === 'reset' || change.key === 'syncEnabledBoards') {
          listener();
        }
      }),
  ],
  stop: (scopeKey) => {
    const scope = parseOfflineBoardKey(scopeKey);
    if (scope) {
      void turnOffOfflineBoard({ scope, scopeKey }, { source: 'task', progressEnabled: true, db: getDatabaseHandle() });
    }
  },
  retry: (scopeKey) => {
    markUserStartedDownload(scopeKey);
    wakeDownloads();
  },
  now: Date.now,
});

/** What moves when a download comes further. The look at it is no news. */
const markOf = (state: TaskState, activity: DownloadActivity | null) => {
  const { phase, fraction, wireBytesDone, rowsProcessed } = activity?.progress ?? {};
  return JSON.stringify([state, phase, fraction, wireBytesDone, rowsProcessed]);
};

export function connectBoardDownloads(io: BoardDownloadIO = theApp()): () => void {
  const { tasks } = io;
  let owner: string | null = null;
  /** The requests with a row, and what was last heard about each. */
  const told = new Map<string, { requestId: string; isUsers: boolean; mark: string }>();
  /** The failed requests whose row they took away, until the engine goes on with them. */
  const cleared = new Set<string>();
  /** The requests that ended since the last look, by board. */
  const ended = new Map<string, DownloadRequest>();

  const rows = () =>
    tasks.ids().flatMap((id) => {
      const record = tasks.get(id);
      return record?.kind === DOWNLOAD_KIND ? [record] : [];
    });

  const tell = (account: string, request: DownloadRequest) => {
    const { scopeKey, requestId } = request;
    const id = downloadTaskId(scopeKey);
    const before = tasks.get(id);
    const last = told.get(scopeKey);
    // The list of taps forgets a board the moment it is done, and its row is still about that tap.
    const isUsers = (last?.requestId === requestId && last.isUsers) || io.startedByUser().includes(scopeKey);
    const origin = isUsers ? 'user' : 'automatic';
    const activity = io.activity(scopeKey);
    const activeScope = io.activeScope();
    const state = downloadState({
      request,
      activity,
      isOtherActive: activeScope !== null && activeScope !== scopeKey,
      waitsForWifi: io.waitsForWifi(scopeKey),
      isOffline: io.isOffline(),
      halt: io.halt(scopeKey),
      origin,
    });
    const mark = markOf(state, activity);
    told.set(scopeKey, { requestId, isUsers, mark });
    if (state.is !== 'failed') {
      cleared.delete(requestId);
    } else if (cleared.has(requestId)) {
      return;
    }
    const name = io.nameOf(scopeKey);
    const title = name === null && before ? before.title : downloadTitle(name);
    const row = { scopeKey, owner: account, title, origin, before, now: io.now() } as const;
    const record = downloadRecord(state, activity, {
      ...row,
      isKeptRunning: io.isKeptRunning(),
      hasMoved: last?.mark !== mark,
    });
    const clear = () => {
      cleared.add(requestId);
      tasks.remove(id);
    };
    tasks.upsert(
      record,
      state.is === 'failed' ? { retry: () => io.retry(scopeKey), clear } : { stop: () => io.stop(scopeKey) },
    );
  };

  const tellEnd = ({ scopeKey, requestId, state, reason }: DownloadRequest) => {
    const id = downloadTaskId(scopeKey);
    const before = tasks.get(id);
    const isTold = told.get(scopeKey)?.requestId === requestId;
    told.delete(scopeKey);
    if (!before || !isTold) {
      return;
    }
    const isDone = state === 'completed';
    // Nothing to say about one that was on the phone already, that they never asked for, or whose board they removed.
    const isWorthTelling = isDone
      ? before.startedAt !== undefined
      : before.origin === 'user' && reason === 'disabled' && before.state.is !== 'failed';
    if (!isWorthTelling) {
      tasks.remove(id);
      return;
    }
    tasks.upsert(endedDownload(before, isDone, io.now()), { clear: () => tasks.remove(id) });
  };

  const look = () => {
    const account = tasks.owner();
    if (account !== owner) {
      owner = account;
      told.clear();
      cleared.clear();
    }
    if (account === null || io.owner() !== account) {
      ended.clear();
      return;
    }
    const over = [...ended.values()];
    ended.clear();
    over.forEach(tellEnd);
    const requests = io.requests().filter((request) => !io.isBeingRemoved(request));
    requests.forEach((request) => tell(account, request));

    // The engine keeps its own downloads, so a row without one is over: also a failed one from an earlier run.
    const live = new Set(requests.map(({ scopeKey }) => scopeKey));
    for (const record of rows()) {
      const scopeKey = scopeKeyOf(record);
      const isStillTrue =
        live.has(scopeKey) ||
        (record.state.is === 'done' && io.isEnabled(scopeKey)) ||
        (record.state.is === 'stopped' && !io.isEnabled(scopeKey));
      if (!isStillTrue) {
        told.delete(scopeKey);
        tasks.remove(record.id);
      }
    }
  };

  // One look for everything that changes together: a tap turns the board on, opens its request and marks it as theirs.
  let isPlanned = false;
  let isOver = false;
  const plan = () => {
    if (isPlanned) {
      return;
    }
    isPlanned = true;
    queueMicrotask(() => {
      isPlanned = false;
      if (!isOver) {
        look();
      }
    });
  };
  const leave = [
    io.subscribeRequests((request) => {
      if (request?.state === 'completed' || request?.state === 'abandoned' || request?.state === 'failed') {
        ended.set(request.scopeKey, request);
      }
      plan();
    }),
    tasks.subscribeOwner(plan),
    ...io.subscribe.map((subscribe) => subscribe(plan)),
  ];
  plan();
  return () => {
    isOver = true;
    leave.forEach((stopHearing) => stopHearing());
  };
}
