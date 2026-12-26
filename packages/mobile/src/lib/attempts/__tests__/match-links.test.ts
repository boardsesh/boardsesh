import { expect, it } from 'vitest';
import { matchVideos, type LostVideo } from '../match-links';
import { linked } from './linked-phone';

const filmedAt = 1_700_000_000_000;
const lost = (id: string, overrides: Partial<LostVideo> = {}): LostVideo => ({
  id,
  filmedMs: filmedAt,
  durationMs: 12_000,
  width: 720,
  height: 1280,
  ...overrides,
});

it('knows a video by its length, its size and when it was filmed, each a little off', () => {
  const picked = linked('one', { durationMs: 12_040, width: 1280, height: 720 }, filmedAt - 900);
  expect(matchVideos([picked], [lost('other', { durationMs: 30_000 }), lost('mine')])).toEqual(['mine']);
});

it.each([
  ['another length', linked('one', { durationMs: 12_200 })],
  ['another size', linked('one', { width: 1080, height: 1920 })],
  ['another time', linked('one', {}, filmedAt + 5_000)],
])('leaves a video alone that has %s', (_name, picked) => {
  expect(matchVideos([picked], [lost('mine')])).toEqual([null]);
});

it('gives each of ours to the one that was filmed nearest to it, and only once', () => {
  const rows = [lost('first'), lost('second', { filmedMs: filmedAt + 1_500 })];
  const picked = [
    linked('b', {}, filmedAt + 1_400),
    linked('a', {}, filmedAt + 100),
    linked('extra', {}, filmedAt + 200),
  ];
  expect(matchVideos(picked, rows)).toEqual(['second', 'first', null]);
});

it('only trusts a video without a time when nothing else could be meant', () => {
  const undated = linked('one', {}, null);
  expect(matchVideos([undated], [lost('mine')])).toEqual(['mine']);
  expect(matchVideos([undated], [lost('mine'), lost('twin')])).toEqual([null]);
  expect(matchVideos([undated, linked('two', {}, null)], [lost('mine')])).toEqual([null, null]);
});
