import { describe, expect, it, vi } from 'vitest';
import { createTaskRegistry, SUMMARY_INTERVAL_MS } from '../registry';
import { summarizeTasks } from '../summary';
import { fakeClock, fraction, task, words } from './task-fixture';

describe('what the summary says', () => {
  it('counts each section and names the worst state', () => {
    const records = [
      task('a', { progress: fraction(0.5) }),
      task('b', { progress: { type: 'unknown' } }),
      task('c', { state: { is: 'paused', by: 'heat' }, progress: fraction(0.2) }),
      task('d', { state: { is: 'queued' }, progress: { type: 'unknown' } }),
      task('e', { state: { is: 'waiting', reason: 'climber-answer' }, progress: fraction(0.9) }),
      task('f', { state: { is: 'done' }, progress: fraction(1) }),
    ];
    expect(summarizeTasks(records)).toEqual({
      runningCount: 2,
      waitingCount: 1,
      needsLookCount: 2,
      worst: 'waiting',
      percent: 50,
    });
    expect(summarizeTasks(records.filter(({ id }) => id !== 'e')).worst).toBe('paused');
    const failed = task('g', { state: { is: 'failed', reason: words('x'), isRetryable: true } });
    expect(summarizeTasks([...records, failed])).toMatchObject({ needsLookCount: 3, worst: 'failed' });
  });

  it('has no percent when no task knows, and stops at 99', () => {
    expect(summarizeTasks([task('a', { progress: { type: 'unknown' } })]).percent).toBeNull();
    expect(summarizeTasks([task('a', { progress: fraction(1) })]).percent).toBe(99);
    expect(summarizeTasks([])).toMatchObject({ worst: null, percent: null });
  });
});

describe('how often the summary is told', () => {
  function setUp() {
    const clock = fakeClock();
    const registry = createTaskRegistry(clock);
    const heard = vi.fn();
    registry.subscribeSummary(heard);
    return { clock, registry, heard };
  }

  it('tells the first change at once and the last one after the interval', () => {
    const { clock, registry, heard } = setUp();
    registry.upsert(task('one'));
    expect(heard).toHaveBeenCalledTimes(1);
    const first = registry.summary();
    registry.upsert(task('one', { progress: fraction(0.1) }));
    registry.upsert(task('one', { progress: fraction(0.2) }));
    expect(registry.summary()).toBe(first);
    clock.advance(SUMMARY_INTERVAL_MS - 1);
    expect(heard).toHaveBeenCalledTimes(1);
    clock.advance(1);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(registry.summary().percent).toBe(20);
    expect(clock.pendingTimers()).toBe(0);
  });

  it('tells at most 4 times in any second of steady ticks', () => {
    const { clock, registry, heard } = setUp();
    const toldAt: number[] = [];
    registry.subscribeSummary(() => toldAt.push(clock.now()));
    for (let tick = 0; tick < 98; tick += 1) {
      registry.upsert(task('one', { progress: fraction(tick / 100) }));
      clock.advance(30);
    }
    clock.advance(1_000);
    expect(registry.summary().percent).toBe(97);
    expect(heard.mock.calls.length).toBeGreaterThan(8);
    toldAt.slice(1).forEach((time, index) => {
      expect(time - (toldAt[index] ?? 0)).toBeGreaterThanOrEqual(SUMMARY_INTERVAL_MS);
    });
  });

  it('drops what it said the moment of a reset, for a listener of the list too', () => {
    const { clock, registry, heard } = setUp();
    registry.upsert(task('one'));
    registry.upsert(task('one', { progress: fraction(0.5) }));
    expect(clock.pendingTimers()).toBe(1);
    const readByList: number[] = [];
    registry.subscribeIds(() => readByList.push(registry.summary().runningCount));
    registry.reset('climber-1');
    expect(registry.summary()).toMatchObject({ runningCount: 0, worst: null, percent: null });
    expect(readByList).toEqual([0]);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(clock.pendingTimers()).toBe(0);
    clock.advance(1_000);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('says nothing when the summary comes out the same', () => {
    const { clock, registry, heard } = setUp();
    registry.upsert(task('one'));
    const first = registry.summary();
    registry.upsert(task('one', { subtitle: words('other') }));
    clock.advance(1_000);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(registry.summary()).toBe(first);
  });

  it('does not get stuck when the clock is set back', () => {
    const { clock, registry, heard } = setUp();
    registry.upsert(task('one'));
    clock.setBack(3_600_000);
    registry.upsert(task('one', { progress: fraction(0.5) }));
    clock.advance(SUMMARY_INTERVAL_MS);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
