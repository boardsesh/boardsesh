import { expect, it } from 'vitest';
import type { LitCandidate } from '../../../db/queries/lit-hold-candidates';
import { mergeLitSides } from '../lit-sides';

const candidate = (uuid: string, supportScore: number, sameHolds = 0): LitCandidate => ({
  uuid,
  frames: '',
  setAngle: null,
  fallback: 0,
  sameHolds,
  supportScore,
});

it('uses fallback matches only when neither direction nor history has a regular candidate', () => {
  const backup = { ...candidate('climb', 80), fallback: 1 };
  const reflected = candidate('climb', 15);
  const logged = candidate('logged', 22);
  expect(mergeLitSides([backup], [reflected])).toEqual([{ ...reflected, reflected: true }]);
  expect(mergeLitSides([logged], [backup])).toEqual([{ ...logged, reflected: false }]);
  expect(mergeLitSides([backup, logged], [])).toEqual([{ ...logged, reflected: false }]);
  expect(mergeLitSides([backup], [{ ...backup, supportScore: 85 }])).toEqual([
    { ...backup, supportScore: 85, reflected: true },
  ]);
});

it('keeps exact matches first, then needs stronger evidence for a reflection', () => {
  const ranked = mergeLitSides(
    [candidate('as filmed', 20), candidate('second', 20)],
    [candidate('exact', 8, 1), candidate('strong', 25), candidate('close', 24)],
  );
  expect(ranked.map((row) => row.uuid)).toEqual(['exact', 'strong', 'as filmed', 'second', 'close']);
});

it('keeps one direction per climb and fills five slots after deduplication', () => {
  const ranked = mergeLitSides(
    [candidate('a', 10), candidate('b', 9), candidate('c', 8), candidate('d', 7)],
    [candidate('a', 18), candidate('b', 12), candidate('e', 10), candidate('f', 9)],
  );
  expect(ranked.map(({ uuid, reflected }) => [uuid, reflected])).toEqual([
    ['a', true],
    ['b', false],
    ['c', false],
    ['d', false],
    ['e', true],
  ]);
});

it('keeps the filmed version of a symmetric climb', () => {
  const exact = candidate('symmetric', 32, 1);
  expect(mergeLitSides([exact], [exact])).toEqual([{ ...exact, reflected: false }]);
});
