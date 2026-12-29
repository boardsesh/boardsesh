import { describe, expect, it } from 'vitest';
import {
  taskActionObject,
  taskDismissActions,
  taskAnnouncementKey,
  taskCapability,
  taskLook,
  taskPercent,
  taskPhaseLine,
  taskRowActions,
  taskStatusParts,
} from '../presentation';
import type { TaskActions, TaskState } from '../types';
import { fraction, task, words } from './task-fixture';

const noop = () => {};
const all: TaskActions = { stop: noop, pause: noop, resume: noop, retry: noop, clear: noop };
const failed: TaskState = { is: 'failed', reason: words('failedWhy'), isRetryable: true };

describe('the look of a state', () => {
  it.each<[TaskState, string]>([
    [{ is: 'queued' }, 'queued'],
    [{ is: 'running' }, 'running'],
    [{ is: 'waiting', reason: 'wifi' }, 'waiting'],
    [{ is: 'waiting', reason: 'ahead-in-line', ahead: 3 }, 'queued'],
    [{ is: 'waiting', reason: 'app-open' }, 'queued'],
    [{ is: 'paused', by: 'system' }, 'paused-system'],
    [{ is: 'paused', by: 'heat' }, 'paused-system'],
    [{ is: 'paused', by: 'user' }, 'paused-user'],
    [{ is: 'stopped' }, 'stopped'],
    [failed, 'failed'],
    [{ is: 'done' }, 'done'],
  ])('%o', (state, look) => {
    expect(taskLook(state)).toBe(look);
  });
});

describe('the status line', () => {
  const parts = (changes: Parameters<typeof task>[1]) => taskStatusParts(task('a', changes));

  it('shows one number while running', () => {
    expect(parts({ progress: { type: 'units', done: 3, total: 12, unit: 'videos' } })).toEqual([
      { kind: 'number', number: { kind: 'count', done: 3, total: 12 } },
    ]);
    expect(parts({ progress: fraction(0.42) })).toEqual([{ kind: 'number', number: { kind: 'percent', percent: 42 } }]);
  });

  it('says what it is doing with no number rather than inventing one', () => {
    expect(parts({ progress: { type: 'unknown' } })).toEqual([{ kind: 'copy', copy: 'working' }]);
    expect(parts({ progress: { type: 'unknown' }, subtitle: words('unpacking') })).toEqual([
      { kind: 'words', words: words('unpacking') },
    ]);
  });

  it('puts the phase words before the number', () => {
    const progress = {
      type: 'phases',
      phases: [{ id: 'one', weight: 1, words: words('one') }],
      current: 0,
      phaseFraction: 0.5,
    } as const;
    expect(parts({ progress })).toEqual([
      { kind: 'words', words: words('one') },
      { kind: 'number', number: { kind: 'percent', percent: 50 } },
    ]);
  });

  it.each<[TaskState, unknown]>([
    [
      { is: 'waiting', reason: 'ahead-in-line', ahead: 3 },
      { kind: 'ahead', count: 3 },
    ],
    [
      { is: 'waiting', reason: 'ahead-in-line' },
      { kind: 'copy', copy: 'queued' },
    ],
    [
      { is: 'waiting', reason: 'signal' },
      { kind: 'copy', copy: 'signal' },
    ],
    [
      { is: 'paused', by: 'system' },
      { kind: 'copy', copy: 'paused-system' },
    ],
    [{ is: 'stopped' }, { kind: 'copy', copy: 'stopped' }],
    [failed, { kind: 'words', words: words('failedWhy') }],
    [{ is: 'done' }, { kind: 'copy', copy: 'done' }],
  ])('%o', (state, part) => {
    expect(parts({ state })).toEqual([part]);
  });
});

describe('the buttons', () => {
  it('pauses first and stops second while running', () => {
    expect(taskRowActions(task('a', { canPause: true }), all)).toEqual({ primary: 'pause', secondary: 'stop' });
    expect(taskRowActions(task('a'), all)).toEqual({ primary: 'stop', secondary: null });
    expect(taskRowActions(task('a', { canStop: false }), all)).toEqual({ primary: null, secondary: null });
  });

  it('resumes a paused task', () => {
    expect(taskRowActions(task('a', { state: { is: 'paused', by: 'user' } }), all)).toEqual({
      primary: 'resume',
      secondary: 'stop',
    });
  });

  it('offers "Try again" only when the actions have it, whatever the record says', () => {
    expect(taskRowActions(task('a', { state: failed }), all)).toEqual({ primary: 'retry', secondary: 'clear' });
    expect(taskRowActions(task('a', { state: failed }), { clear: noop })).toEqual({
      primary: 'clear',
      secondary: null,
    });
  });

  it('has none once done', () => {
    expect(taskRowActions(task('a', { state: { is: 'done' } }), all).primary).toBeNull();
  });

  it('adds Stop or Clear only where the button does something else', () => {
    const swiped = (changes: Parameters<typeof task>[1], offered: TaskActions = all) =>
      taskDismissActions(task('a', changes), offered);
    expect(swiped({ canPause: true })).toEqual(['stop']);
    expect(swiped({ state: { is: 'paused', by: 'user' } })).toEqual(['stop']);
    expect(swiped({ state: failed })).toEqual(['clear']);
  });

  it('has nothing for a row with one action, which is its button', () => {
    expect(taskDismissActions(task('a'), all)).toEqual([]);
    expect(taskDismissActions(task('a', { state: failed }), { clear: noop })).toEqual([]);
    expect(taskDismissActions(task('a', { state: { is: 'done' } }), all)).toEqual([]);
  });

  it('names what a verb acts on', () => {
    expect(taskActionObject('video-post')).toBe('posting');
    expect(taskActionObject('board-download')).toBe('download');
  });
});

describe('the rest of a row', () => {
  it('picks the sentence about leaving the app', () => {
    expect(taskCapability(task('a'))).toBe('keeps-going');
    expect(taskCapability(task('a', { tier: { is: 'needs-app-open' } }))).toBe('needs-app-open');
    expect(taskCapability(task('a', { state: { is: 'paused', by: 'system' } }))).toBe('keeps-going');
  });

  it('fills a done bar and rounds down the rest', () => {
    expect(taskPercent(task('a', { progress: fraction(0.999) }))).toBe(99);
    expect(taskPercent(task('a', { state: { is: 'done' } }))).toBe(100);
    expect(taskPercent(task('a', { progress: { type: 'unknown' } }))).toBeNull();
  });

  it('is news only on a new state or another quarter', () => {
    const at = (value: number) => taskAnnouncementKey(task('a', { progress: fraction(value) }));
    expect(at(0.26)).toBe(at(0.49));
    expect(at(0.49)).not.toBe(at(0.5));
    expect(taskAnnouncementKey(task('a', { state: { is: 'waiting', reason: 'wifi' } }))).not.toBe(
      taskAnnouncementKey(task('a', { state: { is: 'waiting', reason: 'signal' } })),
    );
  });
});

describe("a page's phase line", () => {
  const phases = [{ id: 'copy', weight: 1, words: words('copying') }];
  const progress = { type: 'phases', phases, current: 0, phaseFraction: null } as const;

  it('is the current phase, else the subtitle', () => {
    expect(taskPhaseLine(task('a', { progress }))).toEqual({ words: words('copying'), isShown: true });
    expect(taskPhaseLine(task('a', { subtitle: words('unpacking') }))).toEqual({
      words: words('unpacking'),
      isShown: true,
    });
    expect(taskPhaseLine(task('a'))).toBeNull();
  });

  it('keeps its room, unshown, once the task stops running', () => {
    expect(taskPhaseLine(task('a', { progress, state: { is: 'paused', by: 'user' } }))).toEqual({
      words: words('copying'),
      isShown: false,
    });
    const finished = { ...progress, current: phases.length };
    expect(taskPhaseLine(task('a', { progress: finished }))).toEqual({ words: undefined, isShown: false });
  });
});
