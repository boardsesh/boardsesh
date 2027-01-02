import { describe, expect, it } from 'vitest';
import { isKnownToBeApart, isSamePlace, placeOfActiveBoard, placeOfBoard } from '../arrival-place';
import { GYM_A, GYM_A_DUPLICATE, GYM_B, NO_GYM, testBoard, trimmed } from './arrival-test-boards';

const at = (place: Parameters<typeof testBoard>[1], uuid = 'board') => placeOfBoard(testBoard(uuid, place));
const withoutPosition = (place: typeof GYM_A) => ({ ...place, latitude: null, longitude: null });

describe('isSamePlace', () => {
  it('matches the gym, or a listing within 150 m', () => {
    expect(isSamePlace(at(withoutPosition(GYM_A)), at(withoutPosition(GYM_A), 'other'))).toBe(true);
    expect(isSamePlace(at(GYM_A), at(GYM_A_DUPLICATE))).toBe(true);
    expect(isSamePlace(at(GYM_A), at(GYM_B))).toBe(false);
  });

  it('calls two gyms the same only when their positions say so', () => {
    expect(isSamePlace(at(withoutPosition(GYM_A)), at(GYM_A_DUPLICATE))).toBe(false);
  });

  it('tells walls at no gym apart by the wall', () => {
    expect(isSamePlace(at(NO_GYM, 'home'), at(NO_GYM, 'home'))).toBe(true);
    expect(isSamePlace(at(NO_GYM, 'home'), at(NO_GYM, 'neighbour'))).toBe(false);
  });
});

describe('isKnownToBeApart', () => {
  it('needs both positions, more than 150 m from each other', () => {
    expect(isKnownToBeApart(at(GYM_A), at(GYM_B))).toBe(true);
    expect(isKnownToBeApart(at(GYM_A), at(GYM_A_DUPLICATE))).toBe(false);
    expect(isKnownToBeApart(at(GYM_A), at(withoutPosition(GYM_B)))).toBe(false);
    expect(isKnownToBeApart(at(withoutPosition(GYM_A)), at(GYM_B))).toBe(false);
  });
});

describe('a rounded pin, which may be 800 m off', () => {
  const north = (latitude: number) => at({ ...GYM_B, latitude });
  // Metres from the first latitude to the second: 0.001 of a degree is 111 m.
  it.each([
    ['rounded, 300 m', 51.51, 51.5127, false],
    ['exact, 300 m', 51.51001, 51.5127, true],
    ['rounded, 900 m', 51.51, 51.5181, false],
    ['rounded, 1,000 m', 51.51, 51.519, true],
    ['both rounded, 1,112 m', 51.51, 51.52, false],
    ['both rounded, 2,224 m', 51.51, 51.53, true],
  ])('%s', (_name, first, second, apart) => {
    expect(isKnownToBeApart(north(first), north(second))).toBe(apart);
    expect(isKnownToBeApart(north(second), north(first))).toBe(apart);
  });
});

describe('placeOfActiveBoard', () => {
  const board = testBoard('mine', GYM_A);

  it('is unknown with no board, or only its trimmed copy', () => {
    expect(placeOfActiveBoard(undefined, [board])).toBeNull();
    expect(placeOfActiveBoard(null, [board])).toBeNull();
    expect(placeOfActiveBoard(trimmed(board), [testBoard('other', GYM_B)])).toBeNull();
  });

  it('fills in the trimmed copy, and a missing position, from the climber’s list', () => {
    expect(placeOfActiveBoard(trimmed(board), [board])).toEqual(placeOfBoard(board));
    expect(placeOfActiveBoard(testBoard('mine', withoutPosition(GYM_A)), [board])).toEqual(placeOfBoard(board));
  });

  it('keeps a full copy with no gym as a wall at no gym', () => {
    expect(placeOfActiveBoard(testBoard('home', NO_GYM), [])).toMatchObject({ gymUuid: null, boardUuid: 'home' });
  });
});
