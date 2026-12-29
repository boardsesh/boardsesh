import type { TaskRecord } from '@boardsesh/long-tasks';
import { describe, expect, it } from 'vitest';
import { observeTask, type Moment, type TaskRun } from '../ended-task-event';
import { failed, NOW, stopped, task } from './task-fixture';

/** Tells the records one after another, as the counter does, and collects what was sent. */
function tell(steps: readonly (TaskRecord | undefined | Moment)[]) {
  let run: TaskRun | null = null;
  let previous: TaskRecord | undefined;
  let moment: Moment = { isAway: false, now: NOW };
  const sent: Record<string, unknown>[] = [];
  for (const step of steps) {
    if (step && 'isAway' in step) {
      moment = step;
      continue;
    }
    const observed = observeTask(run, previous, step, moment);
    run = observed.run;
    previous = step;
    if (observed.event) {
      sent.push(observed.event.properties);
    }
  }
  return sent;
}

const running = (changes: Partial<TaskRecord> = {}) => task('a', { startedAt: NOW, ...changes });
const done = (changes: Partial<TaskRecord> = {}) =>
  task('a', { state: { is: 'done' }, startedAt: NOW, endedAt: NOW + 90_000, ...changes });

describe('which changes of a task are an end', () => {
  it.each([
    ['done', done()],
    ['failed', failed('a', { endedAt: NOW + 90_000 })],
    ['stopped', stopped('a', { endedAt: NOW + 90_000 })],
  ])('sends one event when a running task is %s', (outcome, end) => {
    expect(tell([running(), end])).toEqual([expect.objectContaining({ outcome, duration_s: 60, kind: 'video-post' })]);
  });

  it('says nothing for a row that was ended when it was first seen', () => {
    expect(tell([failed('a'), failed('a', { updatedAt: NOW + 1 })])).toEqual([]);
    expect(tell([stopped('a')])).toEqual([]);
    expect(tell([done()])).toEqual([]);
  });

  it('says nothing more when an ended row is told again or changes', () => {
    const refused = failed('a', {
      state: { is: 'failed', reason: { namespace: 'common', key: 'other' }, isRetryable: true },
    });
    expect(tell([running(), failed('a'), failed('a'), refused, done()])).toHaveLength(1);
  });

  it('sends once more when a retry ends, timed from the retry', () => {
    const again = running({ startedAt: undefined, state: { is: 'queued' }, updatedAt: NOW + 600_000 });
    const sent = tell([running(), failed('a'), again, done({ startedAt: undefined, endedAt: NOW + 620_000 })]);
    expect(sent.map(({ outcome, duration_s }) => [outcome, duration_s])).toEqual([
      ['failed', 0],
      ['done', 15],
    ]);
  });

  it('keeps the first start of a run that was paused and gone on with', () => {
    const resumed = running({ startedAt: NOW + 80_000 });
    const paused = running({ state: { is: 'paused', by: 'heat' } });
    expect(tell([running(), paused, resumed, done()])).toEqual([expect.objectContaining({ duration_s: 60 })]);
  });

  it('times an end without a time of its own by the clock', () => {
    const later = { isAway: false, now: NOW + 301_000 };
    expect(tell([running(), later, done({ endedAt: undefined })])).toEqual([
      expect.objectContaining({ duration_s: 300 }),
    ]);
  });

  it('says nothing for a cleared row', () => {
    expect(tell([running(), undefined])).toEqual([]);
    expect(tell([running(), done(), undefined])).toHaveLength(1);
  });

  it('carries no run over to another account', () => {
    expect(tell([running(), done({ owner: 'sam' })])).toEqual([]);
    const sent = tell([
      running({ state: { is: 'paused', by: 'system' } }),
      running({ owner: 'sam' }),
      done({ owner: 'sam' }),
    ]);
    expect(sent).toEqual([expect.objectContaining({ paused_by_system: false })]);
  });
});

describe('what happened on the way', () => {
  const away = { isAway: true, now: NOW };
  const back = { isAway: false, now: NOW };

  it('keeps that the app was away once it was', () => {
    expect(tell([running(), away, running(), back, done()])).toEqual([
      expect.objectContaining({ was_away: true, ended_away: false }),
    ]);
  });

  it('says when it ended away', () => {
    expect(tell([running(), away, done()])).toEqual([expect.objectContaining({ was_away: true, ended_away: true })]);
    expect(tell([running(), done()])).toEqual([expect.objectContaining({ was_away: false, ended_away: false })]);
  });

  it.each([
    [{ is: 'waiting', reason: 'wifi' } as const, true, false],
    [{ is: 'waiting', reason: 'signal' } as const, true, false],
    [{ is: 'waiting', reason: 'climber-answer' } as const, false, false],
    [{ is: 'paused', by: 'system' } as const, false, true],
    [{ is: 'waiting', reason: 'app-open' } as const, false, true],
    [{ is: 'paused', by: 'heat' } as const, false, false],
  ])('remembers %o', (state, waited, pausedBySystem) => {
    expect(tell([running(), running({ state }), running(), done()])).toEqual([
      expect.objectContaining({ waited, paused_by_system: pausedBySystem }),
    ]);
  });

  it('keeps what kept it going after the record let go of it', () => {
    const end = done({ tier: { is: 'needs-app-open' } });
    expect(tell([running(), end])).toEqual([expect.objectContaining({ tier: 'keeps-going', via: 'system-card' })]);
    const open = running({ tier: { is: 'needs-app-open' } });
    const [sent] = tell([open, end]);
    expect(sent).toMatchObject({ tier: 'needs-app-open', origin: 'user' });
    expect(sent).not.toHaveProperty('via');
  });
});
