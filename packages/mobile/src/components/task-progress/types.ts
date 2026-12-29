/**
 * The visual states of one long-running task. `running` with a `null` progress is
 * the "running, unknown length" state, so there are eight looks from seven names.
 */
export type TaskState = 'queued' | 'running' | 'waiting' | 'pausedSystem' | 'pausedUser' | 'failed' | 'done';

/** 0..1, or `null` when there is no trustworthy total. */
export type TaskProgress = number | null;

export type ProgressTone = 'active' | 'frozen' | 'error' | 'done';

export type TaskActionKind = 'stop' | 'pause' | 'resume' | 'retry' | 'clear' | 'open';

export type TaskAction = {
  kind: TaskActionKind;
  /** Verb + object ("Stop download"): visible on text actions, spoken on icon ones. */
  label: string;
  onPress: () => void;
};
