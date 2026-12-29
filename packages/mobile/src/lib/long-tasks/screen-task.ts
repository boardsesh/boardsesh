// Work that lives in its screen: it stops when the screen goes, or the screen is all that knows about it. So there is
// no engine to connect at the start of the app. The screen says what its hook says (`use-screen-task.ts`), and the row
// is there for as long as the screen is. docs/mobile/long-running-tasks.md has the kinds.

import {
  hasEnded,
  type Progress,
  type TaskKind,
  type TaskRecord,
  type TaskState,
  type Words,
} from '@boardsesh/long-tasks';
import { taskTimes } from './adapters/task-times';
import type { LongTasks, RowActions } from './registry';

/** A plain tick is passed on at most four times a second. Anything else goes at once. */
export const SCREEN_TICK_MS = 250;

export type ScreenTask = {
  readonly kind: TaskKind;
  /** One run of the work. The id of the row is the kind and this. */
  readonly run: string;
  /** Whose it is, when the screen knows. Without it, the account that is signed in when the run starts. */
  readonly owner?: string;
  readonly title: Words;
  /** What it is doing right now. */
  readonly subtitle?: Words;
  readonly progress: Progress;
  readonly state: TaskState;
  /** Where the screen is. An empty path is one that opens in different places, so a tap does nothing. */
  readonly home: TaskRecord['home'];
  /** What the screen's hook can do now. Ended rows get `clear` by themselves. */
  readonly actions?: Pick<RowActions, 'stop' | 'retry'>;
};

export type ScreenTaskIO = {
  readonly tasks: Pick<LongTasks, 'upsert' | 'remove' | 'get' | 'actions' | 'owner' | 'subscribeOwner'>;
  readonly now: () => number;
  /** Runs `callback` once after a while. Returns what calls it off. */
  readonly schedule: (callback: () => void, delayMs: number) => () => void;
  /** Goes back to a screen that is open under others. */
  readonly goBackTo: (home: TaskRecord['home']) => void;
};

type Times = Pick<TaskRecord, 'createdAt' | 'startedAt' | 'updatedAt' | 'endedAt'>;

const idOf = ({ kind, run }: ScreenTask) => `${kind}:${run}`;

export function screenTaskRecord(task: ScreenTask, owner: string | null, times: Times): TaskRecord {
  const { kind, title, subtitle, progress, state, home, actions } = task;
  return {
    id: idOf(task),
    kind,
    owner,
    title,
    ...(subtitle && { subtitle }),
    progress,
    state,
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: actions?.stop !== undefined,
    canPause: false,
    confirmStop: false,
    home,
    // It only finishes with the screen in front, which shows it.
    notifyOnDone: 'never',
    // The row is only there while that screen is.
    ownsFailure: true,
    ...times,
  };
}

export type ScreenTaskFeed = {
  /** What the screen says now. Null: there is nothing any more. */
  readonly tell: (task: ScreenTask | null) => void;
  /** Hears when the account is known. The returned function takes the row away. */
  readonly connect: () => () => void;
};

/** Passes one screen's work on to the registry, one row at a time. */
export function createScreenTaskFeed({ tasks, now, schedule, goBackTo }: ScreenTaskIO): ScreenTaskFeed {
  let latest: ScreenTask | null = null;
  /** Of the row at work. The account that started it keeps it. */
  let owner: string | null = null;
  let written: { record: TaskRecord; actions: RowActions } | null = null;
  let writtenAt = 0;
  let callOff: (() => void) | null = null;

  const forget = () => {
    callOff?.();
    callOff = null;
    // Another screen with the same work may have taken the row over. Its actions say whose it is now.
    if (written && tasks.actions(written.record.id) === written.actions) {
      tasks.remove(written.record.id);
    }
    latest = null;
    owner = null;
    written = null;
  };

  /** They stay the same for the registry, and a press calls the newest. */
  const actionsOf = (task: ScreenTask): RowActions => {
    const { state, actions, home } = task;
    return {
      ...(actions?.stop && { stop: () => latest?.actions?.stop?.() }),
      ...(actions?.retry && { retry: () => latest?.actions?.retry?.() }),
      ...(hasEnded(state) && { clear: () => tasks.remove(idOf(task)) }),
      ...(home.path !== '' && { open: () => goBackTo(home) }),
    };
  };
  const namesOf = (actions: RowActions) => Object.keys(actions).join();

  const write = () => {
    callOff?.();
    callOff = null;
    if (!latest) {
      return;
    }
    owner ??= latest.owner ?? tasks.owner();
    if (owner === null) {
      return;
    }
    const { progress, state } = latest;
    const before = written?.record;
    const hasMoved = JSON.stringify([before?.progress, before?.state]) !== JSON.stringify([progress, state]);
    writtenAt = now();
    const record = screenTaskRecord(latest, owner, taskTimes(before, state, writtenAt, hasMoved));
    const actions = actionsOf(latest);
    written = { record, actions };
    tasks.upsert(record, actions);
  };

  /** What a climber sees of it, but for how far it is. */
  const looksOf = ({ title, subtitle, state, home }: Pick<ScreenTask, 'title' | 'subtitle' | 'state' | 'home'>) =>
    JSON.stringify([title, subtitle, state, home]);

  return {
    tell(task) {
      if (!task || (latest && idOf(latest) !== idOf(task))) {
        forget();
      }
      if (!task) {
        return;
      }
      latest = task;
      const before = written;
      if (!before || looksOf(before.record) !== looksOf(task) || namesOf(before.actions) !== namesOf(actionsOf(task))) {
        write();
        return;
      }
      if (callOff || JSON.stringify(before.record.progress) === JSON.stringify(task.progress)) {
        return;
      }
      const wait = writtenAt + SCREEN_TICK_MS - now();
      if (wait <= 0) {
        write();
      } else {
        callOff = schedule(write, wait);
      }
    },
    connect() {
      const leaveOwner = tasks.subscribeOwner(write);
      return () => {
        leaveOwner();
        forget();
      };
    },
  };
}
