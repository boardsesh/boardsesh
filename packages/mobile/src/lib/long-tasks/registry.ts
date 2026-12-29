import {
  createTaskRegistry,
  type TaskActions,
  type TaskRegistry,
  type TaskRegistryOptions,
} from '@boardsesh/long-tasks';
import { isKeptState } from './saved-tasks';
import { createTaskStorage, type TaskStorage } from './task-storage';

// The app's tasks: the shared registry, plus whose tasks may be in it and what outlives a restart.
// docs/mobile/long-running-tasks.md has the rules and how an adapter uses this.

type Listener = () => void;
export type ActionName = keyof TaskActions;

const ACTION_NAMES: readonly ActionName[] = ['stop', 'pause', 'resume', 'retry', 'clear'];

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

export type LongTasksOptions = TaskRegistryOptions & { readonly storage: TaskStorage };

export type LongTasks = Omit<TaskRegistry, 'reset'> & {
  /**
   * Gives a task that is already here its engine's functions, next to those it has. For a row that came back after a
   * restart, which can only be cleared until its adapter does this. False when there is no such task.
   */
  readonly adopt: (id: string, actions: TaskActions) => boolean;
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

export function createLongTasks({ storage, ...options }: LongTasksOptions): LongTasks {
  const registry = createTaskRegistry(options);
  const actionSignal = createSignal();
  const ownerSignal = createSignal();
  let owner: string | null = null;
  let isDeviceRestored = false;

  const actionNames = (id: string) => {
    const actions = registry.actions(id);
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
    const records = registry.ids().flatMap((id) => registry.get(id) ?? []);
    storage.write(
      savedOwner,
      records.filter((record) => record.owner === savedOwner),
    );
  };

  const remove = (id: string) => {
    const record = registry.get(id);
    telling(id, () => registry.remove(id));
    if (record && isKeptState(record)) {
      save(record.owner);
    }
  };

  const restore = (restoredOwner: string | null) => {
    for (const record of storage.read(restoredOwner)) {
      const { id } = record;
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
      restoreDevice();
      const before = registry.get(record.id);
      telling(record.id, () => registry.upsert(record, actions));
      const isKept = isKeptState(record);
      const wasKept = before !== undefined && isKeptState(before);
      if (isKept !== wasKept || (isKept && before?.state.is !== record.state.is)) {
        save(record.owner);
      }
    },
    adopt(id, actions) {
      const record = registry.get(id);
      if (!record) {
        return false;
      }
      telling(id, () => registry.upsert(record, { ...registry.actions(id), ...actions }));
      return true;
    },
    remove,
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
});
