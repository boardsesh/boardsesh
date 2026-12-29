import { describe, expect, it, vi } from 'vitest';
import { EMPTY_SUMMARY, type TaskRecord, type TaskSummary } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { describeRunningNow } from '../running-now';
import { createTaskWords } from '../task-words';

vi.mock('react-i18next', () => ({ useTranslation: vi.fn() }));

const t = ((key: string, params?: Record<string, unknown>) =>
  params && Object.keys(params).length > 0 ? `${key} ${JSON.stringify(params)}` : key) as unknown as TFunction;
const words = createTaskWords(t);

const summary = (changes: Partial<TaskSummary>): TaskSummary => ({ ...EMPTY_SUMMARY, ...changes });

const lead: TaskRecord = {
  id: 'video-post:1',
  kind: 'video-post',
  owner: 'climber',
  title: { namespace: 'common', key: 'posting' },
  progress: { type: 'units', done: 2, total: 3, unit: 'videos' },
  state: { is: 'running' },
  tier: { is: 'needs-app-open' },
  origin: 'user',
  canStop: true,
  canPause: false,
  confirmStop: false,
  home: { path: '/you' },
  notifyOnDone: 'never',
  createdAt: 1,
  updatedAt: 1,
};

describe('the Running now row', () => {
  it('hides with no task', () => {
    expect(describeRunningNow(summary({}), undefined, words, t)).toBeNull();
  });

  it('names the lead task, the others and whether to stay', () => {
    const row = describeRunningNow(summary({ runningCount: 3, worst: 'running', percent: 40 }), lead, words, t);
    expect(row).toMatchObject({
      title: 'mobile.longTasks.row.andMore {"title":"common:posting","count":2}',
      detail: 'mobile.longTasks.status.count {"done":2,"total":3} · mobile.longTasks.capability.needs-app-open',
      count: 3,
      look: 'running',
      progress: 0.4,
    });
  });

  it.each(['server', 'storage'] as const)('gives the ring what a waiting lead waits on: %s', (reason) => {
    const waiting: TaskRecord = { ...lead, state: { is: 'waiting', reason } };
    const row = describeRunningNow(summary({ waitingCount: 1, worst: 'waiting' }), waiting, words, t);
    expect(row).toMatchObject({ look: 'waiting', waitingFor: reason });
  });

  it('gives no reason while something is running', () => {
    const waiting: TaskRecord = { ...lead, state: { is: 'waiting', reason: 'server' } };
    const row = describeRunningNow(summary({ runningCount: 1, waitingCount: 1, worst: 'waiting' }), waiting, words, t);
    expect(row).toMatchObject({ look: 'running', waitingFor: undefined });
  });

  it('says what needs a look beside what runs', () => {
    const row = describeRunningNow(summary({ runningCount: 1, needsLookCount: 1, worst: 'failed' }), lead, words, t);
    expect(row?.title).toBe('common:posting');
    expect(row?.detail).toContain('mobile.longTasks.row.needsLook {"count":1}');
  });

  it('names stopped tasks without a warning', () => {
    const row = describeRunningNow(summary({ needsLookCount: 1, stoppedCount: 1, worst: 'stopped' }), lead, words, t);
    expect(row).toMatchObject({ kind: 'stopped', look: 'stopped', title: 'mobile.longTasks.row.stopped {"count":1}' });
  });

  it('turns to the problem, then to finished', () => {
    expect(describeRunningNow(summary({ needsLookCount: 2, worst: 'failed' }), lead, words, t)).toMatchObject({
      look: 'failed',
      count: 2,
      progress: null,
    });
    expect(describeRunningNow(summary({ worst: 'done' }), lead, words, t)).toMatchObject({ look: 'done' });
  });
});
