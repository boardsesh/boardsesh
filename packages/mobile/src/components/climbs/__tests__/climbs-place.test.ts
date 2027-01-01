import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardGymLink } from '../../gym-page/board-gym-link';
import { climbsPlaceLineLimit, resolveClimbsPlace } from '../climbs-place';

function place(board: UserBoard | null, sprayKindLabel?: string) {
  return resolveClimbsPlace(board, { gym: boardGymLink(board), sprayKindLabel });
}

function board(overrides: Partial<UserBoard> = {}): UserBoard {
  return {
    uuid: 'board-1',
    name: 'TB2',
    boardType: 'tension',
    sizeName: '12 x 12',
    angle: 40,
    gymUuid: 'gym-1',
    gymName: 'Toolbox',
    ...overrides,
  } as unknown as UserBoard;
}

describe('resolveClimbsPlace', () => {
  it('names the board and links its gym, without the angle', () => {
    expect(place(board())).toEqual({
      boardLabel: 'TB2',
      gym: { gymUuid: 'gym-1', gymName: 'Toolbox' },
    });
  });

  it('takes the gym off the front of the board name, since the row says it anyway', () => {
    expect(place(board({ name: 'Toolbox - TB2' }))?.boardLabel).toBe('TB2');
  });

  it('recognises a renamed gym in the board name before the cached gym name refreshes', () => {
    const gym = { gymUuid: 'gym-1', gymName: 'New Gym' };
    expect(resolveClimbsPlace(board({ name: ' New Gym – TB2 ' }), { gym })?.boardLabel).toBe('TB2');
  });

  it('says what the board is when it is named exactly like its gym', () => {
    expect(place(board({ name: 'toolbox' }))?.boardLabel).toBe('Tension • 12 x 12');
  });

  it('looks up the layout and size when the server only sends their ids', () => {
    const kilter = board({
      name: 'Toolbox',
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 7,
      sizeName: null,
      layoutName: null,
    });
    expect(place(kilter)?.boardLabel).toBe('Kilter • Original 12×14');
  });

  it('names a home wall with no gym to open', () => {
    expect(place(board({ name: 'Garage', gymUuid: null, gymName: null }))).toEqual({
      boardLabel: 'Garage',
      gym: null,
    });
  });

  it('does not name or link an unlisted gym, and leaves the board name as it was typed', () => {
    expect(place(board({ name: 'Toolbox - TB2', gymIsListed: false }))).toEqual({
      boardLabel: 'Toolbox - TB2',
      gym: null,
    });
  });

  it('calls an unnamed spray wall by its kind in the reader language', () => {
    const spray = board({ name: '', boardType: 'spray', sizeName: null, gymUuid: null, gymName: null });
    expect(place(spray, 'Mur libre')).toEqual({ boardLabel: 'Mur libre', gym: null });
  });

  it('says nothing with no board', () => {
    expect(place(null)).toBeNull();
  });
});

describe('climbsPlaceLineLimit', () => {
  it('keeps one line at the default size and gives large text or a long board name two', () => {
    expect(climbsPlaceLineLimit('TB2', 1)).toBe(1);
    expect(climbsPlaceLineLimit('TB2', 1.3)).toBe(2);
    expect(climbsPlaceLineLimit('The adjustable Kilter by the stairs', 1)).toBe(2);
  });
});
