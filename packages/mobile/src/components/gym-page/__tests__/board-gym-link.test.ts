import { describe, expect, it } from 'vitest';
import { boardGymLink } from '../board-gym-link';

describe('boardGymLink', () => {
  it("links a board at a gym to that gym's page", () => {
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: 'Toolbox' })).toEqual({ gymUuid: 'gym-1', gymName: 'Toolbox' });
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: ' Toolbox ', gymIsListed: true })).toEqual({
      gymUuid: 'gym-1',
      gymName: 'Toolbox',
    });
  });

  it('keeps the link when the read left out whether the gym is listed', () => {
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: 'Toolbox', gymIsListed: null })).not.toBeNull();
  });

  it('gives no link for a gym left out of discovery, as the board detail sheet does', () => {
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: 'Toolbox', gymIsListed: false })).toBeNull();
  });

  it('gives no link without a gym uuid and a name, as on an older stored board', () => {
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: null })).toBeNull();
    expect(boardGymLink({ gymUuid: 'gym-1', gymName: '  ' })).toBeNull();
    expect(boardGymLink({ gymUuid: null, gymName: 'Toolbox' })).toBeNull();
    expect(boardGymLink({})).toBeNull();
    expect(boardGymLink(null)).toBeNull();
    expect(boardGymLink(undefined)).toBeNull();
  });
});
