import { expect, it, vi } from 'vitest';

vi.mock('../../../lib/clock', () => ({ nowDate: () => new Date(2026, 10, 20) }));

import { saved } from '../../../lib/climb-videos/__tests__/saved';
import { attemptOf, videoDays } from '../sorted-videos';

const at = (year: number, month: number, day: number, hour: number) => new Date(year, month - 1, day, hour).valueOf();
const none: ReadonlySet<string> = new Set();

it('puts the videos under the day they were filmed on, in the order they came', () => {
  const late = saved('late', { recordedAt: at(2026, 11, 17, 21) });
  const clips = [
    late,
    saved('early', { recordedAt: at(2026, 11, 17, 9) }),
    saved('old', { recordedAt: at(2025, 3, 2, 9) }),
  ];
  const days = videoDays(clips, none, 'en-US', 'No day');
  expect(days.map(({ title, videos }) => [title, videos.map(({ id }) => id)])).toEqual([
    ['Tue, Nov 17', ['late', 'early']],
    // The year only when it is another one.
    ['Sun, Mar 2, 2025', ['old']],
  ]);
  expect(attemptOf(days[0].videos[0])).toBe(late);
});

it('puts the ones without a recording time under words that say so, and makes up no time for them', () => {
  const at9 = at(2026, 11, 17, 9);
  const clips = [
    saved('filmed', { recordedAt: at9 }),
    saved('one', { recordedAt: at9, undated: { sessionId: 'evening' } }),
    saved('two', { recordedAt: at(2026, 11, 3, 9), undated: { sessionId: null } }),
  ];
  const days = videoDays(clips, none, 'en-US', 'No day');
  expect(days.map(({ title, videos }) => [title, videos.map(({ id, when }) => [id, when])])).toEqual([
    ['Tue, Nov 17', [['filmed', '9:00 AM']]],
    [
      'No day',
      [
        ['one', ''],
        ['two', ''],
      ],
    ],
  ]);
});

it('gives the same row for the same clip, so a next page draws none of them again', () => {
  const clip = saved('clip', { local: true });
  const rowOf = (posted = none, clips = [clip]) => videoDays(clips, posted, 'en-US', 'No day')[0].videos[0];
  const before = rowOf();
  expect(rowOf(none, [clip, saved('next')])).toBe(before);
  expect(rowOf(new Set(['clip']))).not.toBe(before);
  expect(rowOf(none, [{ ...clip }])).not.toBe(before);
});

it('says at most one thing about a video: that it is posted, or why it does not play', () => {
  const stateOf = (over: Parameters<typeof saved>[1], posted = none) =>
    videoDays([saved('clip', over)], posted, 'en-US', 'No day')[0].videos[0].state;
  expect(stateOf({ local: true })).toBeNull();
  expect(stateOf({ local: false, cloud: false })).toBe('missing');
  expect(stateOf({ local: false, cloud: true })).toBe('cloud');
  expect(stateOf({ local: false, cloud: false }, new Set(['clip']))).toBe('posted');
  // Its post can be gone: who still has one is for the caller to say.
  expect(stateOf({ local: true, postId: 'gone' })).toBeNull();
});
