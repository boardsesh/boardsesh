// How one task reads on a row or a page: its look, its one status line and its buttons. Views render these; the
// words for each come from the app's catalogs.
import { progressNumber, progressFraction, type ProgressNumber } from './progress';
import type { TaskActions, TaskKind, TaskRecord, TaskState, Words } from './types';

/** The visual states. Running with no known fraction is the eighth, told apart by the fraction. */
export type TaskLook =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'paused-system'
  | 'paused-user'
  | 'stopped'
  | 'failed'
  | 'done';

export function taskLook(state: TaskState): TaskLook {
  switch (state.is) {
    case 'paused':
      return state.by === 'user' ? 'paused-user' : 'paused-system';
    case 'waiting':
      // Neither has anything to do with the connection, so they wear the clock.
      return state.reason === 'ahead-in-line' || state.reason === 'app-open' ? 'queued' : 'waiting';
    default:
      return state.is;
  }
}

export type StatusCopy =
  | 'queued'
  | 'wifi'
  | 'signal'
  | 'climber-answer'
  | 'server'
  | 'storage'
  | 'app-open'
  | 'paused-system'
  | 'paused-heat'
  | 'paused-user'
  | 'stopped'
  | 'done'
  | 'working';

export type StatusPart =
  | { readonly kind: 'copy'; readonly copy: StatusCopy }
  /** How many are before this one in a queue. */
  | { readonly kind: 'ahead'; readonly count: number }
  | { readonly kind: 'words'; readonly words: Words }
  | { readonly kind: 'number'; readonly number: Exclude<ProgressNumber, { kind: 'none' }> };

const copy = (name: StatusCopy): readonly StatusPart[] => [{ kind: 'copy', copy: name }];

function phaseWords(record: TaskRecord): Words | undefined {
  const { progress } = record;
  return (progress.type === 'phases' ? progress.phases[progress.current]?.words : undefined) ?? record.subtitle;
}

function runningParts(record: TaskRecord): readonly StatusPart[] {
  const words = phaseWords(record);
  const number = progressNumber(record.progress, record.state);
  const parts: StatusPart[] = [];
  if (words) {
    parts.push({ kind: 'words', words });
  }
  if (number.kind !== 'none') {
    parts.push({ kind: 'number', number });
  }
  return parts.length > 0 ? parts : copy('working');
}

/** A page's line for the step a task is at. */
export type TaskPhaseLine = {
  /** The current phase's words, else the subtitle. */
  readonly words: Words | undefined;
  /** Only while running: otherwise the line keeps its room and says nothing. */
  readonly isShown: boolean;
};

/** Null for a task with no phases and no subtitle: its page has no such line. */
export function taskPhaseLine(record: TaskRecord): TaskPhaseLine | null {
  if (record.progress.type !== 'phases' && !record.subtitle) {
    return null;
  }
  const words = phaseWords(record);
  return { words, isShown: record.state.is === 'running' && words !== undefined };
}

/** The one status line, in parts to join with a middle dot. */
export function taskStatusParts(record: TaskRecord): readonly StatusPart[] {
  const { state } = record;
  switch (state.is) {
    case 'queued':
      return copy('queued');
    case 'running':
      return runningParts(record);
    case 'waiting':
      if (state.reason === 'ahead-in-line') {
        return state.ahead && state.ahead > 0 ? [{ kind: 'ahead', count: state.ahead }] : copy('queued');
      }
      return copy(state.reason);
    case 'paused':
      return copy(`paused-${state.by}`);
    case 'stopped':
      return copy('stopped');
    case 'failed':
      return [{ kind: 'words', words: state.reason }];
    case 'done':
      return state.result ? [{ kind: 'words', words: state.result }] : copy('done');
  }
}

export type TaskActionName = keyof TaskActions;

export type TaskRowActions = {
  /** The row's one button. */
  readonly primary: TaskActionName | null;
  /** The other thing that can be done: a long press, and a screen reader action. */
  readonly secondary: TaskActionName | null;
};

/**
 * The buttons of a task, from what its engine offers right now. "Try again" comes from the offered actions and never
 * from the record.
 */
export function taskRowActions(record: TaskRecord, offered: TaskActions): TaskRowActions {
  const { state } = record;
  const has = (name: TaskActionName) => offered[name] !== undefined;
  const pick = (names: readonly (TaskActionName | false)[]): TaskRowActions => {
    const [primary = null, secondary = null] = names.filter((name): name is TaskActionName => !!name && has(name));
    return { primary, secondary };
  };
  const stop = record.canStop && ('stop' as const);
  switch (state.is) {
    case 'done':
      return { primary: null, secondary: null };
    case 'failed':
    case 'stopped':
      return pick(['retry', 'clear']);
    case 'paused':
      return pick(['resume', stop]);
    case 'queued':
    case 'running':
    case 'waiting':
      return pick([record.canPause && 'pause', stop]);
  }
}

export type TaskDismissAction = 'stop' | 'clear';

/**
 * What a row's swipe, hold menu and screen reader actions offer: Stop or Clear where its button doesn't already do
 * that. A row whose one action is the button has no swipe.
 */
export function taskDismissActions(record: TaskRecord, offered: TaskActions): readonly TaskDismissAction[] {
  const { secondary } = taskRowActions(record, offered);
  return secondary === 'stop' || secondary === 'clear' ? [secondary] : [];
}

export type TaskActionObject = 'posting' | 'download' | 'import' | 'export' | 'check' | 'upload' | 'install';

const ACTION_OBJECTS: Record<TaskKind, TaskActionObject> = {
  'video-post': 'posting',
  'video-import': 'import',
  'cloud-download': 'download',
  'ending-scan': 'check',
  'find-tries': 'check',
  'compare-export': 'export',
  'reel-export': 'export',
  'board-download': 'download',
  'logbook-import': 'import',
  'moonboard-import': 'import',
  'spray-detection': 'check',
  'data-export': 'export',
  'file-logbook-import': 'import',
  'spray-photo-upload': 'upload',
  'wled-install': 'install',
};

/** What "Stop", "Pause" and "Resume" act on: a button says verb and object. */
export function taskActionObject(kind: TaskKind): TaskActionObject {
  return ACTION_OBJECTS[kind];
}

export type TaskCapability = 'keeps-going' | 'needs-app-open';

/**
 * The one sentence about leaving the app, for a screen inside it. "Open Boardsesh to finish" is the system card's
 * sentence (`capability.paused-system`) and is never said here.
 */
export function taskCapability(record: TaskRecord): TaskCapability {
  return record.tier.is;
}

/** Whole percent for a bar, rounded down, or null when the task can't say. A done task is full. */
export function taskPercent(record: TaskRecord): number | null {
  if (record.state.is === 'done') {
    return 100;
  }
  const fraction = progressFraction(record.progress);
  return fraction === null ? null : Math.floor(fraction * 100 + 1e-9);
}

/** Changes only on a new state or another quarter of the way: what a screen reader is told about. */
export function taskAnnouncementKey(record: TaskRecord): string {
  const percent = taskPercent(record);
  const reason = record.state.is === 'waiting' ? record.state.reason : '';
  return `${taskLook(record.state)}:${reason}:${percent === null ? '' : Math.floor(percent / 25)}`;
}
