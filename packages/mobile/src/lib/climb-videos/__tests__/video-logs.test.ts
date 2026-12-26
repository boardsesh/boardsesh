import { expect, it } from 'vitest';
import { createVideoLogs } from '../video-logs';

const on = (id: string, logUuid: string | null | undefined, state = 'READY' as const) => ({ id, state, logUuid });

it('keeps a log and its videos under the id of the log, and a video without one under its own', () => {
  const logs = createVideoLogs();
  expect(logs.learn([on('one', 'log'), on('two', 'log'), on('alone', null)])).toEqual([
    { videoId: 'one', logUuid: 'log' },
    { videoId: 'two', logUuid: 'log' },
  ]);
  expect(['one', 'two', 'alone', 'log'].map(logs.keyOf)).toEqual(['log', 'log', 'alone', 'log']);
  expect(logs.videosOn('log')).toEqual(['one', 'two']);
  // The same list again joins nothing twice.
  expect(logs.learn([on('one', 'log')])).toEqual([]);
});

it('lets go of a log that this climber may not know any more, and hears nothing in a list that did not ask', () => {
  const logs = createVideoLogs();
  logs.learn([on('one', 'log')]);
  logs.learn([on('one', undefined)]);
  expect(logs.logOf('one')).toBe('log');
  logs.learn([on('one', null)]);
  expect([logs.logOf('one'), logs.videosOn('log')]).toEqual([undefined, []]);
});

it.each(['UPLOADING', 'PROCESSING', 'FAILED', 'REMOVED'] as const)('shares nothing with one that is %s', (state) => {
  const logs = createVideoLogs();
  logs.learn([on('one', 'log')]);
  logs.learn([{ id: 'one', state, logUuid: 'log' }]);
  expect(logs.keyOf('one')).toBe('one');
});
