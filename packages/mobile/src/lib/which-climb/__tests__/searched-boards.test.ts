import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { boardsAsBuilt, searchedBoards } from '../searched-boards';

const board = (name: string, changes: Partial<UserBoard> = {}) =>
  ({ name, boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40, ...changes }) as UserBoard;
const namesOf = (boards: ReturnType<typeof searchedBoards>) => boards.map(({ name }) => name);

describe('searchedBoards', () => {
  it('starts with the board they are on, and has it once', () => {
    const active = board('Garage', { boardType: 'tension', layoutId: 9, sizeId: 1, setIds: '8' });
    expect(namesOf(searchedBoards(active, [board('Gym'), active], false))).toEqual(['Garage', 'Gym']);
  });

  it('searches the same wall in two sizes once, on the largest one and at the angle of theirs', () => {
    const found = searchedBoards(board('Garage', { sizeId: 10, setIds: '1', angle: 25 }), [board('Gym')], false);
    expect(found).toHaveLength(1);
    expect(found[0].name).not.toBe('Garage');
    // Size 7 is the largest of this layout, and it takes both sets of holds to find every climb.
    expect(found[0].config).toMatchObject({ boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 25 });
  });

  it('keeps the sizes apart without a signal, because each was downloaded by itself', () => {
    const found = searchedBoards(board('Garage'), [board('Gym', { sizeId: 10 })], true);
    expect(found.map(({ name, config }) => [name, config.sizeId])).toEqual([
      ['Garage', 7],
      ['Gym', 10],
    ]);
  });

  it('stays on the downloaded size when two boards of that size have other sets of holds', () => {
    const [small, ...others] = searchedBoards(
      board('Garage', { sizeId: 10, setIds: '20' }),
      [board('Gym', { sizeId: 10, setIds: '1,20' }), board('Cave', { sizeId: 10, setIds: '1' })],
      true,
    );
    expect(others).toEqual([]);
    // Size 7 is the largest of this layout. It was never downloaded, so nothing would be found on it.
    expect(small.config).toMatchObject({ sizeId: 10, setIds: '1,20' });
  });

  it.each([true, false])('takes the same sets in another order for the same wall, offline: %s', (isOffline) => {
    const found = searchedBoards(
      board('Garage', { sizeId: 10 }),
      [board('Gym', { sizeId: 10, setIds: '20,1' })],
      isOffline,
    );
    expect(found.map(({ name, config }) => [name, config.sizeId, config.setIds])).toEqual([['Garage', 10, '1,20']]);
  });

  it('keeps the sizes of a Woods board apart, which have climbs of their own', () => {
    const woods = { boardType: 'woods', layoutId: 1, setIds: '1' };
    const found = searchedBoards(
      board('Small', { ...woods, sizeId: 1 }),
      [board('Big', { ...woods, sizeId: 2 })],
      false,
    );
    expect(namesOf(found)).toEqual(['Small', 'Big']);
  });

  it('is empty for somebody without boards, and skips one this app does not know', () => {
    expect(searchedBoards(null, [], false)).toEqual([]);
    expect(searchedBoards(null, [board('New', { boardType: 'tomorrow' })], false)).toEqual([]);
  });
});

describe('boardsAsBuilt', () => {
  it('has each board the way it hangs on the wall, and the same wall once', () => {
    const found = boardsAsBuilt([
      board('Garage', { sizeId: 10 }),
      board('Gym'),
      board('Other gym', { setIds: '20,1' }),
      board('New', { boardType: 'tomorrow' }),
    ]);
    expect(found.map(({ name, config }) => [name, config.sizeId])).toEqual([
      ['Garage', 10],
      ['Gym', 7],
    ]);
    expect(new Set(found.map(({ key }) => key)).size).toBe(2);
  });
});
