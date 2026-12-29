import type { IconName } from '../icon-map';
import type { ProgressTone, TaskState } from './types';

export type TaskStateLook = {
  tone: ProgressTone;
  /** Each state has its own glyph, so it reads without colour. Running has none. */
  glyph: IconName | null;
};

const LOOKS: Record<TaskState, TaskStateLook> = {
  queued: { tone: 'frozen', glyph: 'clock' },
  running: { tone: 'active', glyph: null },
  waiting: { tone: 'frozen', glyph: 'offline.unavailable' },
  pausedSystem: { tone: 'frozen', glyph: 'pause' },
  pausedUser: { tone: 'frozen', glyph: 'pause' },
  failed: { tone: 'error', glyph: 'warning' },
  done: { tone: 'done', glyph: 'confirm' },
};

export function taskStateLook(state: TaskState): TaskStateLook {
  return LOOKS[state];
}

/** Stop, pause and resume are glyph buttons; the rest say their words. */
export function isIconAction(kind: 'stop' | 'pause' | 'resume' | 'retry' | 'clear' | 'open'): boolean {
  return kind === 'stop' || kind === 'pause' || kind === 'resume';
}
