import {
  createTaskRegistry,
  type TaskActions,
  type TaskKind,
  type TaskRecord,
  type TaskRegistry,
  type TaskRegistryOptions,
  type Words,
} from '@boardsesh/long-tasks';
import { isLongTasksOn } from './long-tasks-flag';
import { OWNERLESS_KINDS } from './ownerless-kinds';
import { isKeptState, isSavedTheSame } from './saved-tasks';
import { createTaskStorage, type TaskStorage } from './task-storage';

// The app's tasks: the shared registry, plus whose tasks may be in it and what outlives a restart.
// docs/mobile/long-running-tasks.md has the rules and how an adapter uses this.

type Listener = () => void;

/** What a row in this app can do, next to what every task can. */
export type RowActions = TaskActions & {
  /** Opens the task's screen, where a path alone can't. It wins over the record's `home`. */
  readonly open?: () => void;
  /** `clear` throws away work that is nowhere else: ask this first. Without it, clearing takes the row away only. */
  readonly askBeforeClear?: () => Words;
};
export type ActionName = keyof RowActions;

const ACTION_NAMES: readonly ActionName[] = ['stop', 'pause', 'resume', 'retry', 'clear', 'open', 'askBeforeClear'];

function createSignal() {
  const listeners = new Set<Listener>();
  return {
    subscribe: (listener: Listener): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tell: () => [...listeners].forEach((listener) => listener()),
  };
}

export type LongTasksOptions = TaskRegistryOptions & {
  readonly storage: TaskStorage;
  /** Whether rows may be written to the phone. Reading and forgetting always may. */
  readonly maySave: () => boolean;
};

export type LongTasks = Omit<TaskRegistry, 'reset' | 'upsert' | 'actions'> & {
  /** Adds a task or takes over what changed. Actions stay as they were when none are given. */
  readonly upsert: (record: TaskRecord, actions?: RowActions) => void;
  /** Read when the climber presses, not when the row is drawn. */
  readonly actions: (id: string) => RowActions;
  /**
   * Gives a task that is already here its engine's functions, next to those it has. For a row that came back after a
   * restart, which can only be cleared until its adapter does this. False when there is no such task.
   */
  readonly adopt: (id: string, actions: RowActions) => boolean;
  /**
   * Drops the rows of this kind that came back after a restart and that nobody knows: not in `claimedIds`, and not
   * upserted or adopted since. For an adapter whose engine keeps its own tasks, once that engine has loaded them and
   * again after `subscribeOwner`. Without it, a row the engine finished with would stay as a ghost.
   */
  readonly dropUnclaimed: (kind: TaskKind, claimedIds: Iterable<string>) => void;
  /** Which actions the task has right now, joined by commas: the same text until one comes or goes. */
  readonly actionNames: (id: string) => string;
  /** Told when any task gets an action it didn't have, or loses one. */
  readonly subscribeActions: (listener: Listener) => () => void;
  /** The account whose tasks may be here. Null when nobody is signed in, or nobody knows yet. */
  readonly owner: () => string | null;
  /** Told after the owner changed and their saved rows are back. An adapter tells what its engine has again. */
  readonly subscribeOwner: (listener: Listener) => () => void;
  /** Drops the tasks of every other account, and brings back the rows this one left behind. */
  readonly setOwner: (owner: string | null) => void;
  /** An account left the phone: its tasks go from memory and from storage. Nobody's are let in until `setOwner`. */
  readonly forgetAccounts: () => void;
};

export function createLongTasks({ storage, maySave, ...options }: LongTasksOptions): LongTasks {
  const registry = createTaskRegistry(options);
  const actionSignal = createSignal();
  const ownerSignal = createSignal();
  /** Rows from an earlier run that no adapter has said anything about yet. */
  const unclaimedIds = new Set<string>();
  let owner: string | null = null;
  let isDeviceRestored = false;

  /** The registry keeps the object it was given, with what only this app adds. */
  const actionsOf = (id: string): RowActions => registry.actions(id);
  const actionNames = (id: string) => {
    const actions = actionsOf(id);
    return ACTION_NAMES.filter((name) => actions[name] !== undefined).join(',');
  };

  /** A press reads the actions when it happens, so only an action that comes or goes is worth telling. */
  const telling = (id: string, change: () => void) => {
    const namesBefore = actionNames(id);
    change();
    if (actionNames(id) !== namesBefore) {
      actionSignal.tell();
    }
  };

  const save = (savedOwner: string | null) => {
    if (!maySave()) {
      return;
    }
    const records = registry.ids().flatMap((id) => registry.get(id) ?? []);
    storage.write(
      savedOwner,
      records.filter((record) => record.owner === savedOwner),
    );
  };

  const remove = (id: string) => {
    const record = registry.get(id);
    unclaimedIds.delete(id);
    telling(id, () => registry.remove(id));
    if (record && isKeptState(record)) {
      save(record.owner);
    }
  };

  const restore = (restoredOwner: string | null) => {
    for (const record of storage.read(restoredOwner)) {
      const { id } = record;
      if (restoredOwner === null && !OWNERLESS_KINDS.has(record.kind)) {
        continue;
      }
      unclaimedIds.add(id);
      telling(id, () => registry.upsert(record, { clear: () => remove(id) }));
    }
  };

  /** Before the first task of nobody's is saved, or that would write over the rows from the last run. */
  const restoreDevice = () => {
    if (!isDeviceRestored) {
      isDeviceRestored = true;
      restore(null);
    }
  };

  const dropAccountsBut = (keep: string | null) => {
    const owners = new Set(registry.ids().map((id) => registry.get(id)?.owner ?? null));
    for (const leaving of owners) {
      if (leaving !== null && leaving !== keep) {
        registry.reset(leaving);
      }
    }
    actionSignal.tell();
  };

  return {
    ...registry,
    upsert(record, actions) {
      // An engine can be a step behind a sign-out. The next climber never sees what it still says.
      if (record.owner !== null && record.owner !== owner) {
        return;
      }
      if (record.owner === null && !OWNERLESS_KINDS.has(record.kind)) {
        if (__DEV__) {
          console.warn(`[long-tasks] refused a ${record.kind} task without an owner`);
        }
        return;
      }
      restoreDevice();
      const before = registry.get(record.id);
      unclaimedIds.delete(record.id);
      telling(record.id, () => registry.upsert(record, actions));
      const isKept = isKeptState(record);
      const wasKept = before !== undefined && isKeptState(before);
      if (isKept !== wasKept || (isKept && wasKept && !isSavedTheSame(before, record))) {
        save(record.owner);
      }
    },
    adopt(id, actions) {
      const record = registry.get(id);
      if (!record) {
        return false;
      }
      unclaimedIds.delete(id);
      telling(id, () => registry.upsert(record, { ...registry.actions(id), ...actions }));
      return true;
    },
    dropUnclaimed(kind, claimedIds) {
      const claimed = new Set(claimedIds);
      [...unclaimedIds].filter((id) => registry.get(id)?.kind === kind && !claimed.has(id)).forEach(remove);
    },
    remove,
    actions: actionsOf,
    actionNames,
    subscribeActions: actionSignal.subscribe,
    owner: () => owner,
    subscribeOwner: ownerSignal.subscribe,
    setOwner(nextOwner) {
      restoreDevice();
      if (nextOwner === owner) {
        return;
      }
      owner = nextOwner;
      dropAccountsBut(nextOwner);
      if (nextOwner !== null) {
        // A sign-out that never ran left the last account's rows behind.
        storage.forgetAccounts(nextOwner);
        restore(nextOwner);
      }
      ownerSignal.tell();
    },
    forgetAccounts() {
      const hadOwner = owner !== null;
      owner = null;
      dropAccountsBut(null);
      storage.forgetAccounts(null);
      if (hadOwner) {
        ownerSignal.tell();
      }
    },
  };
}

/** The one the app uses. It reads nothing from the phone until its first task or owner. */
export const longTasks: LongTasks = createLongTasks({
  now: Date.now,
  schedule: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
  storage: createTaskStorage(Date.now),
  maySave: isLongTasksOn,
});
