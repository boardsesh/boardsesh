import { describe, expect, it } from 'vitest';
import { shouldNotify, SUCCESS_NOTICE_FLOOR_MS, type NotifyQuestion } from '../notify';
import { task, words } from './task-fixture';

const done = { state: { is: 'done' } } as const;
const failed = { state: { is: 'failed', reason: words('longTasks.failed'), isRetryable: true } } as const;
const asks = { state: { is: 'waiting', reason: 'climber-answer' } } as const;
const LONG = SUCCESS_NOTICE_FLOOR_MS;

type Row = [string, Partial<NotifyQuestion>, ReturnType<typeof shouldNotify>];

describe('which notification a task that ended gets', () => {
  it.each<Row>([
    ['a long task done while away', {}, 'success'],
    ['one just under the floor', { durationMs: LONG - 1 }, null],
    ['a quick one that the phone says has failed', { durationMs: 0, isFailureUp: true }, 'success'],
    ['done in front of the climber', { wasAway: false }, null],
    ['done without permission', { hasPermission: false }, null],
    ['done and asked never to say so', { record: task('one', { ...done, notifyOnDone: 'never' }) }, null],
    ['automatic work done', { record: task('one', { ...done, origin: 'automatic' }) }, null],
    ['a failure while away', { record: task('one', failed) }, 'failure'],
    ['a quick failure', { record: task('one', failed), durationMs: 0 }, 'failure'],
    ['a failure asked never to say so', { record: task('one', { ...failed, notifyOnDone: 'never' }) }, null],
    ['a failure in front of the climber', { record: task('one', failed), wasAway: false }, null],
    ['a failure without permission', { record: task('one', failed), hasPermission: false }, null],
    ['automatic work that failed', { record: task('one', { ...failed, origin: 'automatic' }) }, null],
    ['one that needs their answer, however quick', { record: task('one', asks), durationMs: 0 }, 'needs-look'],
    ['one that asks in front of them', { record: task('one', asks), wasAway: false }, null],
    ['one that waits for signal', { record: task('one', { state: { is: 'waiting', reason: 'signal' } }) }, null],
    [
      'done with another notice that says so',
      { record: task('one', { ...done, notifyOnDone: 'failure-only' }), durationMs: 10 * LONG },
      null,
    ],
    [
      'a quick failure that no other notice tells',
      { record: task('one', { ...failed, notifyOnDone: 'failure-only' }), durationMs: 0 },
      'failure',
    ],
    [
      'that failure in front of the climber',
      { record: task('one', { ...failed, notifyOnDone: 'failure-only' }), wasAway: false },
      null,
    ],
    ['a task the climber stopped', { record: task('one', { state: { is: 'stopped' } }) }, null],
    ['a task still running', { record: task('one') }, null],
  ])('%s', (_name, changes, expected) => {
    const question = { record: task('one', done), wasAway: true, hasPermission: true, durationMs: LONG };
    expect(shouldNotify({ ...question, ...changes })).toBe(expected);
  });
});
