import { describe, expect, it } from 'vitest';
import { isGymForHome } from '../home-gym';

const gym = { ownerId: 'staff', isPublic: true, isListed: true };
const mine = { ownerId: 'me' };

describe('isGymForHome', () => {
  it.each([
    ['a listed public gym', gym, mine, true],
    ["the climber's own listed public gym", { ...gym, ownerId: 'me' }, mine, true],
    ["somebody else's private gym", { ...gym, isPublic: false }, mine, true],
    ['the private gym a typed location makes', { ownerId: 'me', isPublic: false, isListed: true }, mine, false],
    ['an unlisted gym', { ...gym, isListed: false }, mine, false],
    ['a private gym with a board whose owner is hidden', { ...gym, isPublic: false }, { ownerId: null }, false],
    ['no answer', undefined, mine, false],
    ['a gym that is gone', null, mine, false],
  ])('%s', (_which, details, board, expected) => {
    expect(isGymForHome(details, board as never)).toBe(expected);
  });
});
