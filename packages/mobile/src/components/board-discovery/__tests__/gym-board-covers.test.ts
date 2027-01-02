import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { gymBoardCovers, inShownOrder, type GymRowInput } from '../gym-board-covers';

const AT_GYM = { gymUuid: 'gym-1', gymName: 'Blochaus' };
const board = (uuid: string, name: string, more: Partial<UserBoard> = {}): UserBoard =>
  ({
    uuid,
    name,
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 40,
    isAngleAdjustable: true,
    ...more,
  }) as UserBoard;

const KILTER = board('kilter', 'Blochaus - Kilter Board Original', AT_GYM);
const MOON = board('moon', 'MoonBoard 2024', { ...AT_GYM, boardType: 'moonboard', layoutId: 3, sizeId: 1 });
const TENSION = board('tension', 'Aurora wall', AT_GYM);
const FAR = board('far', 'The far one', { gymUuid: 'gym-2', gymName: 'Klättercentret' });

const row = (input: Partial<GymRowInput> = {}) =>
  gymBoardCovers({
    gymUuid: 'gym-1',
    leadUuids: [KILTER.uuid],
    activeBoard: KILTER,
    ownBoards: [],
    gymBoards: [TENSION, MOON, KILTER],
    rememberedAngles: {},
    ...input,
  });
const uuids = (covers: { board: UserBoard }[]) => covers.map((cover) => cover.board.uuid);

describe('the boards in the row', () => {
  it('lead with the board you’re on, and mark it', () => {
    expect(row().map(({ name, size, angle, isCurrent }) => [name, size, angle, isCurrent])).toEqual([
      ['Kilter Original', null, '40°', true],
      ['Aurora wall', null, '40°', false],
      ['MoonBoard 2024', null, '40°', false],
    ]);
  });

  it('are each there once, and none from another gym', () => {
    expect(uuids(row({ ownBoards: [FAR, MOON, KILTER] }))).toEqual(['kilter', 'moon', 'tension']);
  });

  it('only grow at the end when the gym’s list answers', () => {
    const ownBoards = [board('wall-10', 'Wall 10', AT_GYM), board('wall-2', 'Wall 2', AT_GYM)];
    const before = uuids(row({ ownBoards, gymBoards: undefined }));
    expect(before).toEqual(['kilter', 'wall-2', 'wall-10']);
    expect(uuids(row({ ownBoards })).slice(0, before.length)).toEqual(before);
  });

  it('take the opener’s order for the leading ones, and skip one nobody knows', () => {
    expect(uuids(row({ leadUuids: ['moon', 'gone', 'tension'] }))).toEqual(['moon', 'tension', 'kilter']);
  });

  it('have the board you’re on when its stored copy has lost its gym', () => {
    const bare = board('kilter', 'Kilter Board Original');
    expect(uuids(row({ activeBoard: bare, gymBoards: [MOON] }))).toEqual(['kilter', 'moon']);
  });

  it('leave out a type this app doesn’t know, on any list', () => {
    const unknown = board('new-make', 'The new one', { ...AT_GYM, boardType: 'no-such-board' });
    const covers = row({ leadUuids: ['new-make', 'kilter'], ownBoards: [unknown], gymBoards: [unknown, MOON] });
    expect(uuids(covers)).toEqual(['kilter', 'moon']);
  });

  it('lose a saved board that was taken off the gym, also when it leads', () => {
    const removed = board('kilter', 'Kilter Board Original');
    expect(uuids(row({ activeBoard: removed, ownBoards: [removed], gymBoards: [MOON] }))).toEqual(['moon']);
  });

  it('mark nothing for a climber who never picked one', () => {
    expect(row({ activeBoard: null }).some(({ isCurrent }) => isCurrent)).toBe(false);
  });
});

describe('what the row says about a board', () => {
  it('shows the angle the board you’re on is set to, not an older one', () => {
    expect(row({ activeBoard: { ...KILTER, angle: 25 }, ownBoards: [KILTER] })[0].angle).toBe('25°');
  });

  it('shows the angle a pick would set: the last one on this phone, and the listed one without it', () => {
    const fixed = board('fixed', 'Fixed', { ...AT_GYM, isAngleAdjustable: false });
    const covers = row({ gymBoards: [MOON, TENSION, fixed], rememberedAngles: { kilter: 10, moon: 25, fixed: 25 } });
    expect(covers.map(({ angle }) => angle)).toEqual(['40°', '25°', '40°', '40°']);
  });

  it('shows no angle it may have to take back while the last ones are still being read', () => {
    expect(row({ rememberedAngles: null }).map(({ angle }) => angle)).toEqual(['40°', null, null]);
  });

  it('tells two boards of one name apart by size', () => {
    const small = board('small', 'Homewall', { ...AT_GYM, layoutId: 8, sizeId: 17 });
    const large = board('large', 'Homewall', { ...AT_GYM, layoutId: 8, sizeId: 21 });
    expect(row({ gymBoards: [small, large] }).map(({ size }) => size)).toEqual([null, '7x10', '10x10']);
  });
});

it('keeps the boards on screen where they are, with new ones after them', () => {
  const shown = uuids(row());
  const afterPick = row({ leadUuids: [], activeBoard: MOON, ownBoards: [MOON], gymBoards: [FAR, TENSION, KILTER] });
  expect(uuids(afterPick)).not.toEqual([...shown, 'far']);
  expect(uuids(inShownOrder(afterPick, shown))).toEqual([...shown, 'far']);
  expect(uuids(inShownOrder(row({ gymBoards: [MOON] }), shown))).toEqual(['kilter', 'moon']);
});
