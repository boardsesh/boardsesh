import { expect, it } from 'vitest';
import { newPass } from '../../check-questions/queue';
import type { CheckCard } from '../../check-questions/types';
import { film } from '../../check-questions/__tests__/import';
import { askAgain, cardsFor, leftToFile, patchFor, skipVideo, videosIn } from '../check-pass';

const card = (id: string, ...videoIds: string[]): CheckCard => ({
  id,
  type: 'which-climb',
  videoIds,
  question: { key: 'check.whichClimb.question' },
  answers: [],
});

it('asks about the videos of this visit, also in a card that has others', () => {
  const queue = { cards: [card('mine', 'a', 'b'), card('theirs', 'c')], unasked: [] };
  expect(cardsFor(queue, [], new Set(['b'])).map(({ id }) => id)).toEqual(['mine']);
  expect(videosIn(cardsFor(queue, [], null))).toBe(3);
});

it('offers to take out a video whose file is gone, after the questions', () => {
  const videos = [film('gone', 1, { missing: true }), film('cloud', 2)];
  const cards = cardsFor({ cards: [card('one', 'a')], unasked: ['gone', 'cloud'] }, videos, null);
  expect(cards.map(({ id }) => id)).toEqual(['one', 'gone:gone']);
  expect(cardsFor({ cards: [], unasked: ['gone'] }, videos, new Set(['other']))).toEqual([]);
});

it('asks again what was skipped, and not what was left out', () => {
  const pass = { ...skipVideo(newPass, 'a'), leftOut: new Set(['b']) };
  expect(pass.skipped).toEqual(new Set(['a']));
  expect(askAgain(pass)).toMatchObject({ skipped: new Set(), leftOut: new Set(['b']) });
});

it('writes a climb and a result, and nothing for the rest', () => {
  expect(patchFor({ kind: 'set-outcome', outcome: 'send', project: null })).toEqual({ outcome: 'send', project: null });
  expect(patchFor({ kind: 'leave-out' })).toBeNull();
  expect(patchFor({ kind: 'remember' })).toBeNull();
});

it('saves only what the answer settled and no run files', () => {
  expect(leftToFile(['before'], ['before', 'run', 'answered'], new Set(['run']))).toEqual(['answered']);
});
