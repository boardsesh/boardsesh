// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import type { Archive } from '../../../lib/attempts/use-archive';
import { getDeviceTimezone } from '../../../lib/device-timezone';
import { formatDateForDisplay } from '../../logbook/climbed-at';
import { sendDraft } from '../send-draft';
import {
  change,
  HOUR,
  isSent,
  log,
  open,
  phone,
  post,
  problem,
  row,
  settled,
  tap,
  timeOf,
} from './post-on-log-harness';

// Posting a saved video that nobody knows the filming time of. When it came in says nothing about its log.

const LOOSE = { sessionId: null };
const EVENING = { sessionId: 'evening' };
/** On the board of the climb, and it is on right now. */
const NOW_ON = { id: 'now', boardPath: '/b/kilter/1/1/1/40' };

beforeEach(() => {
  phone.logbook = [log('today', 2), log('old', 300)];
  phone.audiences = { today: 'public', old: 'followers' };
});

it('asks which log, instead of taking the one of the day it came in', async () => {
  await open(null, {}, LOOSE);
  expect(row()).toBe('Which log?');
  expect(post().disabled).toBe(true);
  await change();
  expect(screen.queryByRole('radio', { checked: true })).toBeNull();
});

it('goes on the log that they pick', async () => {
  phone.logbook = [log('today', 2), log('old', 300, { tries: 7 })];
  await open(null, {}, LOOSE);
  await change();
  await tap('Sent in 7 · 40°', 'radio');
  await tap('Post');
  expect(phone.posts).toMatchObject([{ logUuid: 'old', isBoundToLog: true }]);
  expect([phone.saves, isSent()]).toEqual([[], true]);
});

it('stays on the log that it is on', async () => {
  await open(null, { logUuids: ['old'] }, LOOSE);
  expect(row()).toContain('Sent in 4 · 40°');
  await tap('Post');
  expect(phone.posts).toMatchObject([{ logUuid: 'old' }]);
});

it('never leaves the log to the server while the logbook is on its way', async () => {
  phone.fetched = new Set();
  const { again } = await open(null, {}, LOOSE);
  expect([row(), post().disabled]).toEqual([
    'Your logbook · Whoever can see your log can watchGetting your logs',
    true,
  ]);
  phone.fetched = new Set(['abc']);
  again();
  await settled();
  expect([row(), post().disabled]).toEqual(['Which log?', true]);
});

it('doesn’t put a new log in the session that is on now', async () => {
  phone.logbook = [];
  phone.session = { ...NOW_ON, startedAt: new Date(phone.now - HOUR).toISOString() };
  await open(null, {}, LOOSE);
  expect(row()).toContain(`Today, ${timeOf(0)}`);
  await tap('Post');
  expect(phone.saves).toMatchObject([{ climbedAt: new Date(phone.now).toISOString() }]);
  expect(phone.saves[0]).not.toHaveProperty('sessionId');
});

it('puts a new log in the session it was imported for, on that day and without a time', async () => {
  phone.logbook = [];
  phone.session = { ...NOW_ON, startedAt: new Date(phone.now - HOUR).toISOString() };
  const startedAt = new Date(phone.now - 72 * HOUR);
  phone.past = { evening: { startedAt: startedAt.toISOString() } };
  await open(null, {}, EVENING);
  expect(row()).not.toContain('Today');
  expect(row()).not.toContain(timeOf(72));
  await tap('Post');
  expect(phone.saves).toMatchObject([
    {
      sessionId: 'evening',
      climbedAt: startedAt.toISOString(),
      reportingTime: { precision: 'day', date: formatDateForDisplay(startedAt), timeZone: getDeviceTimezone() },
    },
  ]);
});

it('asks for that session when it posts, and saves no log on another day when nobody answers', async () => {
  phone.logbook = [];
  const askSession = vi.fn<typeof phone.askSession>(async () => ({ isError: true }));
  phone.askSession = askSession;
  await open(null, {}, EVENING);
  await tap('Post');
  expect(askSession).toHaveBeenCalledExactlyOnceWith('evening');
  expect([phone.saves, phone.posts]).toEqual([[], []]);
  expect(problem()).toContain('Your log didn’t save');
});

it('saves the log without a session that is gone by now', async () => {
  phone.logbook = [];
  await open(null, {}, EVENING);
  await tap('Post');
  expect(phone.saves).toHaveLength(1);
  expect(phone.saves[0]).not.toHaveProperty('sessionId');
});

it('is opened without a time from the library', () => {
  const attempt = { id: 'one', recordedAt: phone.now, durationMs: 9_000, startMs: 0, endMs: 9_000, tickUuid: null };
  const draft = (changes: Partial<Attempt>) =>
    sendDraft({ owner: 'me' } as Archive, { ...attempt, ...changes } as Attempt, 'one.mp4');
  expect(draft({})).toMatchObject({ filmedMs: phone.now });
  expect(draft({ undated: EVENING })).toMatchObject({ filmedMs: null, undated: EVENING });
});
