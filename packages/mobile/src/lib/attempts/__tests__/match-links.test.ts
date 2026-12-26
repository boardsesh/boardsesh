import { expect, it } from 'vitest';
import { isSameFilm, matchVideos, type LostVideo } from '../match-links';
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
  expect(matchVideos([picked], [lost('other', { durationMs: 30_000 }), lost('mine')], false)).toEqual(['mine']);
});

it.each([
  ['another length', linked('one', { durationMs: 12_200 })],
  ['another size', linked('one', { width: 1080, height: 1920 })],
  ['another time', linked('one', {}, filmedAt + 5_000)],
])('leaves a video alone that has %s', (_name, picked) => {
  expect(matchVideos([picked], [lost('mine')], true)).toEqual([null]);
});

it('gives each of ours to the one that was filmed nearest to it, and only once', () => {
  const rows = [lost('first'), lost('second', { filmedMs: filmedAt + 1_500 })];
  const picked = [
    linked('b', {}, filmedAt + 1_400),
    linked('a', {}, filmedAt + 100),
    linked('extra', {}, filmedAt + 200),
  ];
  expect(matchVideos(picked, rows, false)).toEqual(['second', 'first', null]);
});

it('only trusts a video without a time when nothing else could be meant', () => {
  const undated = linked('one', {}, null);
  expect(matchVideos([undated], [lost('mine')], true)).toEqual(['mine']);
  expect(matchVideos([undated], [lost('mine'), lost('twin')], true)).toEqual([null]);
  expect(matchVideos([undated, linked('two', {}, null)], [lost('mine')], true)).toEqual([null, null]);
});

it('takes a new video for a lost one only when both say as much about when they were filmed', () => {
  const undated = linked('one', {}, null);
  expect(matchVideos([undated], [lost('mine')], false)).toEqual([null]);
  expect(matchVideos([linked('one')], [lost('mine', { filmedMs: null })], false)).toEqual([null]);
  expect(matchVideos([undated], [lost('mine', { filmedMs: null })], false)).toEqual(['mine']);
});

it('tells the same film in two places by its length, size and time, and never without a time', () => {
  expect(isSameFilm(lost('copy'), lost('link', { filmedMs: filmedAt + 900, durationMs: 12_040 }))).toBe(true);
  expect(isSameFilm(lost('copy'), lost('link', { width: 1280, height: 720 }))).toBe(true);
  expect(isSameFilm(lost('copy'), lost('link', { filmedMs: filmedAt + 5000 }))).toBe(false);
  expect(isSameFilm(lost('copy'), lost('link', { durationMs: 12_200 }))).toBe(false);
  expect(isSameFilm(lost('copy', { filmedMs: null }), lost('link', { filmedMs: null }))).toBe(false);
});
