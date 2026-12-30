import { describe, expect, it } from 'vitest';
import { EMPTY_SUMMARY, summarizeTasks, type TaskSummary } from '../summary';
import {
  homeRow,
  homeTabIndicator,
  leadTaskId,
  ringStep,
  settingsAttentionRow,
  settingsRow,
  taskListItems,
  tasksBesideCard,
  warningCount,
} from '../surfaces';
import type { TaskRecord } from '../types';
import { fraction, task } from './task-fixture';
import { taskSection, type TaskSection } from '../sections';

const summary = (changes: Partial<TaskSummary>): TaskSummary => ({ ...EMPTY_SUMMARY, ...changes });

describe('the Home tab', () => {
  it.each([
    [0, 0],
    [24, 0],
    [25, 25],
    [74, 50],
    [99, 75],
    [100, 100],
  ])('%i percent draws the %i step', (percent, step) => {
    expect(ringStep(percent)).toBe(step);
  });

  it('draws nothing with no work, or only finished work', () => {
    expect(homeTabIndicator(EMPTY_SUMMARY)).toEqual({ kind: 'none' });
    expect(homeTabIndicator(summary({ worst: 'done' }))).toEqual({ kind: 'none' });
  });

  it('draws a ring, with no step while nothing knows how far it is', () => {
    expect(homeTabIndicator(summary({ runningCount: 1, percent: 60 }))).toEqual({ kind: 'ring', step: 50 });
    expect(homeTabIndicator(summary({ waitingCount: 1 }))).toEqual({ kind: 'ring', step: null });
  });

  it('does not warn about what the climber stopped', () => {
    const stopped = { needsLookCount: 1, stoppedCount: 1, worst: 'stopped' } as const;
    expect(homeTabIndicator(summary(stopped))).toEqual({ kind: 'none' });
    expect(homeTabIndicator(summary({ ...stopped, runningCount: 1, percent: 30 }))).toEqual({ kind: 'ring', step: 25 });
  });

  it('still warns about a failure or a pause beside a stop', () => {
    expect(homeTabIndicator(summary({ needsLookCount: 2, stoppedCount: 1 }))).toEqual({ kind: 'attention' });
  });

  it('leaves server jobs out of the ring', () => {
    const serverOnly = { runningCount: 1, serverRunningCount: 1, percent: 40 };
    expect(homeTabIndicator(summary(serverOnly))).toEqual({ kind: 'none' });
    expect(homeRow(summary(serverOnly))).toMatchObject({ kind: 'active', others: 0, isRunning: true });
  });

  it('puts what needs a look first', () => {
    expect(homeTabIndicator(summary({ runningCount: 2, needsLookCount: 1 }))).toEqual({ kind: 'attention' });
  });
});

describe('the Running now row', () => {
  it('counts the others beside the lead', () => {
    expect(homeRow(summary({ runningCount: 2, waitingCount: 1, worst: 'waiting' }))).toEqual({
      kind: 'active',
      others: 2,
      needsLook: 0,
      isRunning: true,
    });
  });

  it('turns to what needs a look once nothing is at work', () => {
    expect(homeRow(summary({ needsLookCount: 2, worst: 'failed' }))).toEqual({ kind: 'needs-look', count: 2 });
  });

  it('counts stopped tasks without a warning, so the sheet stays reachable', () => {
    expect(homeRow(summary({ needsLookCount: 2, stoppedCount: 2 }))).toEqual({ kind: 'stopped', count: 2 });
    expect(homeRow(summary({ needsLookCount: 3, stoppedCount: 2 }))).toEqual({ kind: 'needs-look', count: 1 });
    expect(homeRow(summary({ runningCount: 1, needsLookCount: 1, stoppedCount: 1 }))).toMatchObject({ needsLook: 0 });
  });

  it('stays for finished tasks and hides with none', () => {
    expect(homeRow(summary({ worst: 'done' }))).toEqual({ kind: 'finished' });
    expect(homeRow(EMPTY_SUMMARY)).toEqual({ kind: 'hidden' });
  });
});

describe('a task with a card of its own on Home', () => {
  const answer = { is: 'waiting', reason: 'climber-answer' } as const;
  const videos = task('import', { kind: 'video-import', progress: fraction(0.2) });
  const post = task('post', { progress: fraction(0.6) });
  const auto = task('auto', { origin: 'automatic' });
  const rowBeside = (records: readonly TaskRecord[]) => homeRow(tasksBesideCard(records, 'import').summary);

  it.each([
    ['at work', videos],
    ['waiting for an answer', { ...videos, state: answer }],
    ['done', { ...videos, state: { is: 'done' } as const }],
    ['stopped', { ...videos, state: { is: 'stopped' } as const }],
  ])('gives the row nothing to say on its own: %s', (_, card) => {
    expect(homeRow(summarizeTasks([card])).kind).not.toBe('hidden');
    expect(rowBeside([card])).toEqual({ kind: 'hidden' });
  });

  it('leaves the row to the others, with their own lead, count and percent', () => {
    const { summary: beside, leadId } = tasksBesideCard([videos, auto, post], 'import');
    expect(homeRow(beside)).toEqual({ kind: 'active', others: 0, needsLook: 0, isRunning: true });
    expect(beside.percent).toBe(60);
    expect(leadId).toBe('post');
    expect(tasksBesideCard([videos, auto], 'import').leadId).toBeUndefined();
  });

  it('stays in the ring of the tab', () => {
    expect(homeTabIndicator(summarizeTasks([videos]))).toEqual({ kind: 'ring', step: 0 });
    expect(homeTabIndicator(summarizeTasks([{ ...videos, state: answer }]))).toEqual({ kind: 'attention' });
  });

  it('changes nothing for tasks it is not one of', () => {
    expect(tasksBesideCard([post], 'import').summary).toEqual(summarizeTasks([post]));
  });
});

describe('work nobody asked for', () => {
  const automatic = task('auto', { origin: 'automatic', progress: fraction(0.1) });
  const mine = task('mine', { state: { is: 'queued' }, progress: { type: 'unknown' } });
  const originIn = (records: readonly TaskRecord[]) => (id: string) => records.find((each) => each.id === id)?.origin;

  it('never leads the row, also when it is in an earlier section than the climber’s', () => {
    expect(leadTaskId(['auto', 'mine'], originIn([automatic, mine]))).toBe('mine');
    expect(leadTaskId(['auto'], originIn([automatic]))).toBeUndefined();
  });

  it('is not counted and draws no ring', () => {
    expect(homeRow(summarizeTasks([automatic]))).toEqual({ kind: 'hidden' });
    expect(homeTabIndicator(summarizeTasks([automatic]))).toEqual({ kind: 'none' });
    expect(homeRow(summarizeTasks([automatic, mine]))).toMatchObject({ kind: 'active', others: 0 });
    expect(homeTabIndicator(summarizeTasks([automatic, mine]))).toEqual({ kind: 'ring', step: null });
  });

  const failure = { is: 'failed', reason: { namespace: 'common', key: 'why' }, isRetryable: true } as const;
  const autoFailed = task('auto-failed', { origin: 'automatic', state: failure });
  const autoStopped = task('auto-stopped', { origin: 'automatic', state: { is: 'stopped' } });
  const failed = task('failed', { state: failure });
  const stopped = task('stopped', { state: { is: 'stopped' } });
  const running = task('running', { progress: fraction(0.5) });

  it('fails without a word on Home, and is in Settings and the sheet', () => {
    const alone = summarizeTasks([autoFailed]);
    expect(warningCount(alone)).toBe(0);
    expect(homeTabIndicator(alone)).toEqual({ kind: 'none' });
    expect(homeRow(alone)).toEqual({ kind: 'hidden' });
    expect(settingsAttentionRow(alone)).toEqual({ kind: 'needs-look', count: 1 });
    expect(taskListItems(['auto-failed'], () => taskSection(autoFailed.state)).map(({ key }) => key)).toEqual([
      'section:needs-look',
      'auto-failed',
    ]);
  });

  it('adds nothing to the warning about their own failure', () => {
    const both = summarizeTasks([autoFailed, failed]);
    expect(warningCount(both)).toBe(1);
    expect(homeTabIndicator(both)).toEqual({ kind: 'attention' });
    expect(homeRow(both)).toEqual({ kind: 'needs-look', count: 1 });
    expect(settingsAttentionRow(both)).toEqual({ kind: 'needs-look', count: 2 });
  });

  it('is taken off once when it was stopped, also beside one they stopped', () => {
    expect(warningCount(summarizeTasks([autoStopped]))).toBe(0);
    const both = summarizeTasks([autoStopped, stopped]);
    expect(both).toMatchObject({ needsLookCount: 2, stoppedCount: 1, automaticNeedsLookCount: 1 });
    expect(warningCount(both)).toBe(0);
    expect(homeRow(both)).toEqual({ kind: 'stopped', count: 1 });
    expect(settingsAttentionRow(both)).toEqual({ kind: 'needs-look', count: 1 });
    expect(warningCount(summarizeTasks([autoStopped, stopped, failed]))).toBe(1);
  });

  it('leaves the ring and both rows to what they have at work', () => {
    const beside = summarizeTasks([autoFailed, running]);
    expect(homeTabIndicator(beside)).toEqual({ kind: 'ring', step: 50 });
    expect(homeRow(beside)).toMatchObject({ kind: 'active', others: 0, needsLook: 0 });
    expect(settingsAttentionRow(beside)).toEqual(homeRow(beside));
  });

  it.each([[[]], [[failed]], [[stopped]], [[mine]], [[task('done', { state: { is: 'done' } })]]])(
    'has the same row in Settings as on Home without any (%#)',
    (records) => {
      expect(settingsAttentionRow(summarizeTasks(records))).toEqual(homeRow(summarizeTasks(records)));
    },
  );
});

describe('the Settings row', () => {
  const automatic = task('auto', { origin: 'automatic' });

  it('leads to the sheet when only automatic work is there, which Home leaves out', () => {
    const alone = summarizeTasks([automatic]);
    expect(settingsRow(alone, 1)).toEqual({ kind: 'activity' });
    expect(homeRow(alone)).toEqual({ kind: 'hidden' });
  });

  it('is the row on Home for anything the climber asked for, and gone with no task', () => {
    const both = summarizeTasks([automatic, task('mine')]);
    expect(settingsRow(both, 2)).toEqual(homeRow(both));
    expect(settingsRow(summary({ worst: 'done' }), 1)).toEqual({ kind: 'finished' });
    expect(settingsRow(EMPTY_SUMMARY, 0)).toEqual({ kind: 'hidden' });
  });
});

describe('the activity list', () => {
  const sections: Record<string, TaskSection> = { a: 'finished', b: 'running', c: 'running', d: 'needs-look' };

  it('groups by section in a fixed order and marks each card end', () => {
    const items = taskListItems(['b', 'c', 'd', 'a', 'gone'], (id) => sections[id]);
    expect(items.map((item) => item.key)).toEqual([
      'section:running',
      'b',
      'c',
      'section:needs-look',
      'd',
      'section:finished',
      'a',
    ]);
    expect(items[1]).toMatchObject({ isFirst: true, isLast: false });
    expect(items[2]).toMatchObject({ isFirst: false, isLast: true });
  });

  it('is empty with no tasks', () => {
    expect(taskListItems([], () => undefined)).toEqual([]);
  });
});
