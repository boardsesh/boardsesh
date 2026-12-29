import type { TaskActions, TaskRecord, TaskState } from '@boardsesh/long-tasks';

// Fake tasks for the task-progress stories. Real records carry catalog keys; a
// story has none for a title. Keep `.` and `:` out of these: they would be read
// as key separators.

// `defaultValue` is what gets drawn: without it the line would read "common:Finding holds".
export const storyWords = (text: string) => ({ namespace: 'common', key: text, params: { defaultValue: text } });

const noop = () => {};
/** Everything an engine could offer. The row picks from it by state. */
export const STORY_ACTIONS: TaskActions = { stop: noop, pause: noop, resume: noop, retry: noop, clear: noop };

export function storyTask(id: string, title: string, changes: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    kind: 'video-post',
    owner: 'story',
    title: storyWords(title),
    progress: { type: 'unknown' },
    state: { is: 'running' },
    tier: { is: 'keeps-going', via: 'system-card' },
    origin: 'user',
    canStop: true,
    canPause: false,
    confirmStop: false,
    home: { path: '/you' },
    notifyOnDone: 'when-away',
    createdAt: 1,
    updatedAt: 1,
    ...changes,
  };
}

const units = (done: number, total: number) => ({ type: 'units', done, total, unit: 'videos' }) as const;
const fraction = (value: number) => ({ type: 'fraction', fraction: value }) as const;
const failed: TaskState = { is: 'failed', reason: storyWords('Could not make this video'), isRetryable: true };

/** The eight states, one task each. */
export const STORY_TASKS: readonly TaskRecord[] = [
  storyTask('queued', 'Finding holds', {
    kind: 'spray-detection',
    state: { is: 'waiting', reason: 'ahead-in-line', ahead: 3 },
  }),
  storyTask('known', 'Posting 3 videos', { progress: units(2, 3), canPause: true }),
  storyTask('unknown', 'Downloading Kilter Board Original 12 x 12', {
    kind: 'board-download',
    subtitle: storyWords('Unpacking climbs'),
  }),
  storyTask('waiting', 'Importing 12 videos', {
    kind: 'video-import',
    progress: fraction(0.25),
    state: { is: 'waiting', reason: 'wifi' },
  }),
  storyTask('system', 'Checking your videos', {
    kind: 'ending-scan',
    progress: fraction(0.5),
    state: { is: 'paused', by: 'system' },
    tier: { is: 'needs-app-open' },
  }),
  storyTask('user', 'Downloading Kilter Board Original 12 x 12', {
    kind: 'board-download',
    progress: fraction(0.42),
    state: { is: 'paused', by: 'user' },
  }),
  storyTask('failed', 'Making your video', { kind: 'compare-export', progress: fraction(0.7), state: failed }),
  storyTask('done', 'Posted 3 videos', { progress: units(3, 3), state: { is: 'done' } }),
];

export const storyTaskById = (id: string): TaskRecord => STORY_TASKS.find((task) => task.id === id) as TaskRecord;
