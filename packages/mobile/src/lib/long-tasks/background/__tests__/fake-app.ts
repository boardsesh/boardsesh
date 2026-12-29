import type { TaskRecord } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { vi } from 'vitest';
import { fakeNativeWork } from '../../../background-work/__tests__/fake-native-work';
import { shareWork } from '../../../background-work/share-work';
import { createLongTasks, type RowActions } from '../../registry';
import { fakePhone, task } from '../../__tests__/task-fixture';
import { createCardKinds } from '../card-kinds';
import { createHalts } from '../halts';
import { runBackgroundPolicy } from '../policy';
import type { BackgroundKind, Message } from '../types';

const said = ((key: string, params: Record<string, string | number> = {}) =>
  [key.replace('backgroundWork.', ''), ...Object.values(params)].join(' ')) as unknown as TFunction;

const signal = <Told = void>() => {
  const listeners = new Set<(told: Told) => void>();
  return {
    subscribe: (listener: (told: Told) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tell: (told: Told) => listeners.forEach((listener) => listener(told)),
    size: () => listeners.size,
  };
};

/**
 * The policy with two kinds, posts and the scan, on a card of their own making. Time is vitest's: call
 * `vi.useFakeTimers()` first.
 */
export async function fakeApp({
  posts = {},
  scan = {},
}: { posts?: Partial<BackgroundKind>; scan?: Partial<BackgroundKind> } = {}) {
  const system = fakeNativeWork();
  const shared = shareWork(system.native);
  const halts = createHalts();
  const cardKinds = createCardKinds();
  const tasks = createLongTasks({
    now: Date.now,
    schedule: () => () => {},
    storage: fakePhone().storage(),
    maySave: () => false,
  });
  tasks.setOwner('alex');
  const app = { state: 'active', changed: signal() };
  const asked = signal();
  const notices = signal<Message>();
  const words: BackgroundKind['words'] = (_t, { key, params }) => [key, ...Object.values(params ?? {})].join(' ');
  const kinds: BackgroundKind[] = [
    {
      kind: 'video-post',
      work: shared.source('posting'),
      words,
      button: (_say, action) => `${action} posting`,
      asked: asked.subscribe,
      notices: notices.subscribe,
      ...posts,
    },
    { kind: 'ending-scan', work: shared.source('scan'), words, button: (_say, action) => `${action} check`, ...scan },
  ];
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const stop = runBackgroundPolicy({
    kinds,
    tasks,
    shared,
    halts,
    cardKinds,
    app: {
      isFront: () => app.state === 'active',
      isAway: () => app.state === 'background',
      subscribe: app.changed.subscribe,
    },
    translate: () => ({ t: said, tCommon: said }) as never,
  });
  await settle();
  const begins = () => system.native.begin.mock.calls.length;
  return {
    ...system,
    tasks,
    halts,
    cardKinds,
    stop,
    settle,
    begins,
    card: () => system.native.update.mock.lastCall?.[0],
    /** One post, by default at work and with a percent. */
    async post(id: string, change: Partial<TaskRecord> = {}, actions?: RowActions) {
      const title = { namespace: 'video', key: 'Posting', params: { count: 3 } };
      tasks.upsert(task(id, { title, updatedAt: Date.now(), ...change }), actions);
      await settle();
    },
    async scans(id: string, done: number, change: Partial<TaskRecord> = {}, actions?: RowActions) {
      const title = { namespace: 'video', key: 'Checking' };
      const progress = { type: 'units', done, total: 10, unit: 'videos' } as const;
      const record = task(id, { kind: 'ending-scan', title, progress, updatedAt: Date.now(), ...change });
      tasks.upsert(record, actions);
      await settle();
    },
    async ask() {
      asked.tell();
      await settle();
    },
    async go(state: 'active' | 'inactive' | 'background') {
      app.state = state;
      app.changed.tell();
      await settle();
    },
    notify: notices.tell,
    listening: () => asked.size() + app.changed.size() + notices.size(),
  };
}
