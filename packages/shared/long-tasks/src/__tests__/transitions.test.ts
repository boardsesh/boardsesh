import { describe, expect, it } from 'vitest';
import { applyTransition, canTransition } from '../transitions';
import type { TaskState } from '../types';
import { task, words } from './task-fixture';

const STATES = {
  queued: { is: 'queued' },
  running: { is: 'running' },
  waiting: { is: 'waiting', reason: 'wifi' },
  paused: { is: 'paused', by: 'user' },
  stopped: { is: 'stopped' },
  failed: { is: 'failed', reason: words('longTasks.failed'), isRetryable: true },
  done: { is: 'done' },
} as const satisfies Record<TaskState['is'], TaskState>;

const ALLOWED: Record<TaskState['is'], readonly TaskState['is'][]> = {
  queued: ['running', 'waiting', 'paused', 'stopped', 'failed', 'done'],
  running: ['waiting', 'paused', 'stopped', 'failed', 'done'],
  waiting: ['running', 'paused', 'stopped', 'failed', 'done'],
  paused: ['queued', 'running', 'waiting', 'stopped', 'failed', 'done'],
  stopped: ['queued'],
  failed: ['queued'],
  done: [],
};

const names = Object.keys(STATES) as TaskState['is'][];
const pairs = names.flatMap((from) => names.map((to) => ({ from, to, isAllowed: ALLOWED[from].includes(to) })));

describe('which state may follow which', () => {
  it.each(pairs)('$from to $to: $isAllowed', ({ from, to, isAllowed }) => {
    expect(canTransition(STATES[from], STATES[to])).toBe(isAllowed);
    const record = task('one', { state: STATES[from] });
    const result = applyTransition(record, STATES[to], 9_000);
    expect(result.isApplied).toBe(isAllowed);
    if (result.isApplied) {
      expect(result.record.state).toBe(STATES[to]);
      expect(result.record.updatedAt).toBe(9_000);
    } else {
      expect(result.record).toBe(record);
      expect(result.reason).toBe(from === to ? 'same-state' : 'not-allowed');
    }
  });

  it('lets a wait and a pause change their reason', () => {
    expect(canTransition(STATES.waiting, { is: 'waiting', reason: 'signal' })).toBe(true);
    const inLine = { is: 'waiting', reason: 'ahead-in-line', ahead: 3 } as const;
    expect(canTransition(inLine, { ...inLine, ahead: 2 })).toBe(true);
    expect(canTransition(inLine, { ...inLine })).toBe(false);
    expect(canTransition(STATES.paused, { is: 'paused', by: 'heat' })).toBe(true);
  });

  it('does not queue a failure that cannot be tried again', () => {
    expect(canTransition({ ...STATES.failed, isRetryable: false }, STATES.queued)).toBe(false);
  });
});

describe('the times a transition stamps', () => {
  const move = (record: ReturnType<typeof task>, state: TaskState, now: number) => {
    const result = applyTransition(record, state, now);
    expect(result.isApplied).toBe(true);
    return result.record;
  };

  it('keeps the first start through waits and pauses, and stamps the end', () => {
    const queued = task('one', { state: STATES.queued });
    const waiting = move(queued, STATES.waiting, 2_000);
    expect(waiting.startedAt).toBeUndefined();
    const running = move(waiting, STATES.running, 3_000);
    expect(running.startedAt).toBe(3_000);
    const again = move(move(running, STATES.paused, 4_000), STATES.running, 5_000);
    expect(again.startedAt).toBe(3_000);
    expect(again.endedAt).toBeUndefined();
    expect(move(again, STATES.done, 6_000)).toMatchObject({ startedAt: 3_000, endedAt: 6_000, createdAt: 1_000 });
  });

  it('starts over on a retry', () => {
    const failed = task('one', { state: STATES.failed, startedAt: 2_000, endedAt: 3_000 });
    const queued = move(failed, STATES.queued, 4_000);
    expect('startedAt' in queued || 'endedAt' in queued).toBe(false);
    expect(move(queued, STATES.running, 5_000).startedAt).toBe(5_000);
    // The record before is left as it was.
    expect(failed.endedAt).toBe(3_000);
  });
});
