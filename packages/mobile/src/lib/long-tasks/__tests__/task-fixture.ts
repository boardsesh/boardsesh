import type { TaskRecord } from '@boardsesh/long-tasks';
import { createLongTasks, type LongTasks } from '../registry';
import { createTaskStorage } from '../task-storage';

export const NOW = 1_800_000_000_000;
export const DAY_MS = 24 * 60 * 60 * 1000;

const words = (key: string) => ({ namespace: 'common', key });

export function task(id: string, changes: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    kind: 'video-post',
    owner: 'alex',
    title: { ...words('longTasks.posting'), params: { climb: 'Slab day', count: 2 } },
    progress: { type: 'fraction', fraction: 0 },
    state: { is: 'running' },
    tier: { is: 'keeps-going', via: 'system-card' },
    origin: 'user',
    canStop: true,
    canPause: false,
    confirmStop: false,
    home: { path: '/you', params: { tab: 'videos' } },
    notifyOnDone: 'when-away',
    createdAt: NOW - 5_000,
    updatedAt: NOW,
    ...changes,
  };
}

export const failed = (id: string, changes: Partial<TaskRecord> = {}): TaskRecord =>
  task(id, {
    state: { is: 'failed', reason: words('longTasks.noSignal'), isRetryable: true },
    endedAt: NOW,
    ...changes,
  });

export const stopped = (id: string, changes: Partial<TaskRecord> = {}): TaskRecord =>
  task(id, { state: { is: 'stopped' }, endedAt: NOW, ...changes });

/** A phone whose storage outlives the app, and counts what is written to it. */
export function fakePhone() {
  const disk = new Map<string, string>();
  const writes: string[] = [];
  let time = NOW;
  return {
    disk,
    writes,
    setTime: (next: number) => {
      time = next;
    },
    storage: () =>
      createTaskStorage(
        () => time,
        () => ({
          getString: (key) => disk.get(key),
          set: (key, saved) => {
            writes.push(key);
            disk.set(key, typeof saved === 'string' ? saved : '');
          },
          remove: (key) => {
            writes.push(key);
            return disk.delete(key);
          },
          getAllKeys: () => [...disk.keys()],
        }),
      ),
  };
}

/** The app from its start: only what is on the phone is the same as before. */
export function launch(phone: ReturnType<typeof fakePhone>, owner?: string | null, maySave = () => true): LongTasks {
  const tasks = createLongTasks({ now: () => NOW, schedule: () => () => {}, storage: phone.storage(), maySave });
  if (owner !== undefined) {
    tasks.setOwner(owner);
  }
  return tasks;
}
