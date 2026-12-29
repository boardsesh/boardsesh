import type { AccessibilityValue } from 'react-native';
import type { TaskActionName, TaskKind, TaskLook } from '@boardsesh/long-tasks';
import type { IconName } from '../icon-map';
import type { ProgressTone, TaskProgress } from './types';

export type TaskStateLook = {
  tone: ProgressTone;
  /** Each state has its own glyph, so it reads without colour. Running has none. */
  glyph: IconName | null;
};

const LOOKS: Record<TaskLook, TaskStateLook> = {
  queued: { tone: 'frozen', glyph: 'clock' },
  running: { tone: 'active', glyph: null },
  waiting: { tone: 'frozen', glyph: 'offline.unavailable' },
  'paused-system': { tone: 'frozen', glyph: 'info' },
  'paused-user': { tone: 'frozen', glyph: 'pause' },
  // Their own Stop is not a fault: no red.
  stopped: { tone: 'frozen', glyph: 'stop.fill' },
  failed: { tone: 'error', glyph: 'warning' },
  done: { tone: 'done', glyph: 'confirm' },
};

export function taskStateLook(look: TaskLook): TaskStateLook {
  return LOOKS[look];
}

/** Every trailing action is one glyph button, so all bars end on the same line. */
export const TASK_ACTION_ICONS: Record<TaskActionName, IconName> = {
  stop: 'stop.fill',
  pause: 'pause',
  resume: 'play.fill',
  retry: 'refresh',
  clear: 'close',
};

/** A record carries no picture, so a row without one shows what kind of work it is. */
export const TASK_KIND_GLYPHS: Record<TaskKind, IconName> = {
  'video-post': 'video',
  'video-import': 'video',
  'cloud-download': 'offline.download',
  'ending-scan': 'search',
  'find-tries': 'search',
  'compare-export': 'compare',
  'reel-export': 'video',
  'board-download': 'offline.download',
  'logbook-import': 'logbook',
  'moonboard-import': 'logbook',
  'spray-detection': 'photo',
  'data-export': 'upload',
  'file-logbook-import': 'logbook',
  'spray-photo-upload': 'photo',
  'wled-install': 'lightbulb',
};

/** What a screen reader hears for a bar: the percent when there is one, and the status line. */
export function progressAccessibilityValue(progress: TaskProgress, text: string | undefined): AccessibilityValue {
  if (progress === null) {
    return { text };
  }
  return { min: 0, max: 100, now: Math.round(Math.min(Math.max(progress, 0), 1) * 100), text };
}
