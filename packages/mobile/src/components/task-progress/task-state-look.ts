import type { AccessibilityValue } from 'react-native';
import type { IconName } from '../icon-map';
import type { ProgressTone, TaskActionKind, TaskProgress, TaskState } from './types';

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

/** Every trailing action is one glyph button, so all bars end on the same line. */
export const TASK_ACTION_ICONS: Record<TaskActionKind, IconName> = {
  stop: 'stop.fill',
  pause: 'pause',
  resume: 'play.fill',
  retry: 'refresh',
  clear: 'close',
  open: 'play.circle',
};

/** What a screen reader hears for a bar: the percent when there is one, and the status line. */
export function progressAccessibilityValue(progress: TaskProgress, text: string | undefined): AccessibilityValue {
  if (progress === null) {
    return { text };
  }
  return { min: 0, max: 100, now: Math.round(Math.min(Math.max(progress, 0), 1) * 100), text };
}
