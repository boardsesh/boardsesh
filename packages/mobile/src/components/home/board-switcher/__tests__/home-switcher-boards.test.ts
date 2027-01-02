import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  describeGymBoards,
  homeSwitcherBoards,
  type SwitcherBoards,
  type SwitcherBoardsInput,
} from '../home-switcher-boards';
import { homeSwitcherItems } from '../home-switcher-items';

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
const FAR = board('far', 'The far one', { gymUuid: 'gym-2', gymName: 'Klättercentret', angle: 30 });
const GARAGE = board('garage', 'Garage', { layoutId: 8, sizeId: 17, angle: 35 });

const build = (input: Partial<SwitcherBoardsInput> = {}) =>
  homeSwitcherBoards({
    anchor: KILTER,
    currentUuid: KILTER.uuid,
    currentAngle: 40,
    gymBoards: [MOON, KILTER],
    isGymLoading: false,
    ownBoards: [FAR, MOON, GARAGE],
    rememberedAngles: {},
    ...input,
  });
const uuids = (boards: { board: UserBoard }[] | undefined) => boards?.map((each) => each.board.uuid);

describe('this gym, then the other boards', () => {
  it('leads with the board you’re on, marks it, and lists nothing twice', () => {
    const { gym, own } = build();
    expect(gym).toMatchObject({ name: 'Blochaus', isLoading: false });
    expect(gym?.boards.map(({ name, place, angle, isCurrent }) => [name, place, angle, isCurrent])).toEqual([
      ['Kilter Original', null, '40°', true],
      ['MoonBoard 2024', null, '40°', false],
    ]);
    expect(own.map(({ name, place, angle, isCurrent }) => [name, place, angle, isCurrent])).toEqual([
      ['The far one', 'Klättercentret', '30°', false],
      ['Garage', '7x10', '35°', false],
    ]);
  });

  it.each([
    ['a gym with one board', KILTER, [KILTER]],
    ['a gym whose list it may not read', KILTER, []],
    ['a gym whose list could not be read', KILTER, undefined],
    ['no gym', GARAGE, undefined],
  ])('has one list on a board at %s, and leads with it', (_where, anchor, gymBoards) => {
    const { gym, own } = build({ anchor, currentUuid: anchor.uuid, gymBoards, ownBoards: [FAR, anchor] });
    expect(gym).toBeNull();
    expect(uuids(own)).toEqual([anchor.uuid, 'far']);
    expect(own.map(({ isCurrent }) => isCurrent)).toEqual([true, false]);
  });

  it('has the board you’re on in this gym’s row when the gym’s list leaves it out', () => {
    expect(uuids(build({ gymBoards: [MOON] }).gym?.boards)).toEqual(['kilter', 'moon']);
  });

  it('keeps its place for this gym’s boards while they are read', () => {
    const { gym, own } = build({ gymBoards: undefined, isGymLoading: true, ownBoards: [KILTER, FAR] });
    expect(gym).toMatchObject({ name: 'Blochaus', isLoading: true });
    expect(uuids(gym?.boards)).toEqual(['kilter']);
    expect(uuids(own)).toEqual(['far']);
  });

  it('moves only the mark after a pick, as the sheet is still on its way out', () => {
    const before = build();
    const after = build({ currentUuid: 'garage', currentAngle: 20 });
    expect(uuids(after.gym?.boards)).toEqual(uuids(before.gym?.boards));
    expect(uuids(after.own)).toEqual(uuids(before.own));
    expect(after.gym?.boards.some(({ isCurrent }) => isCurrent)).toBe(false);
    expect(after.own[1]).toMatchObject({ isCurrent: true, angle: '20°' });
  });
});

describe('what it says about a board', () => {
  it('shows the angle a switch lands on', () => {
    const fixed = board('fixed', 'Fixed', { angle: 20, isAngleAdjustable: false });
    const { own } = build({
      ownBoards: [FAR, GARAGE, fixed],
      rememberedAngles: { far: 55, fixed: 45 },
    });
    expect(own.map(({ angle }) => angle)).toEqual(['55°', '35°', '20°']);
  });

  it('shows the angle the board you’re on is set to, not an older one', () => {
    expect(build({ currentAngle: 25, rememberedAngles: { kilter: 50 } }).gym?.boards[0].angle).toBe('25°');
  });

  it('names where a board without a gym is when its record says', () => {
    const { own } = build({ ownBoards: [{ ...GARAGE, locationName: ' Home ' }] });
    expect(own[0].place).toBe('Home');
  });

  it('tells two boards of one name apart by size', () => {
    const small = board('small', 'Homewall', { ...AT_GYM, layoutId: 8, sizeId: 17 });
    const large = board('large', 'Homewall', { ...AT_GYM, layoutId: 8, sizeId: 21 });
    expect(build({ gymBoards: [KILTER, small, large] }).gym?.boards.map(({ place }) => place)).toEqual([
      null,
      '7x10',
      '10x10',
    ]);
    const elsewhere = { gymUuid: 'gym-2', gymName: 'Klättercentret' };
    const { own } = build({
      ownBoards: [
        { ...small, ...elsewhere },
        { ...large, ...elsewhere },
      ],
    });
    expect(own.map(({ place }) => place)).toEqual(['Klättercentret · 7x10', 'Klättercentret · 10x10']);
  });
});

describe('the rows', () => {
  const rows = (
    boards: SwitcherBoards,
    more: { isLoadingOwn?: boolean; hasMore?: boolean; hasNote?: boolean; isStacked?: boolean } = {},
  ) =>
    homeSwitcherItems({ boards, isLoadingOwn: false, hasMore: false, hasNote: false, isStacked: false, ...more }).map(
      ({ key }) => key,
    );

  it('are this gym’s covers, then the other boards', () => {
    expect(rows(build())).toEqual(['gymHeading', 'covers', 'ownHeading', 'far', 'garage']);
  });

  it('are all in one column at large text', () => {
    expect(rows(build(), { isStacked: true })).toEqual(['gymHeading', 'kilter', 'moon', 'ownHeading', 'far', 'garage']);
  });

  it('have no second heading over nothing', () => {
    expect(rows(build({ ownBoards: [] }))).toEqual(['gymHeading', 'covers']);
    expect(rows(build({ ownBoards: [] }), { hasNote: true })).toEqual(['gymHeading', 'covers', 'note']);
  });

  it('end with the way to the rest', () => {
    expect(rows(build(), { hasMore: true }).slice(-2)).toEqual(['garage', 'more']);
  });

  it('hold the place of boards that are still being read', () => {
    expect(rows(build({ ownBoards: [] }), { isLoadingOwn: true })).toEqual([
      'gymHeading',
      'covers',
      'ownHeading',
      'skeleton-1',
      'skeleton-2',
    ]);
  });
});

describe('boards the climber may be standing at, at another gym', () => {
  const AT_FAR = { gymUuid: 'gym-2', gymName: 'Klättercentret' };
  const NEXT = board('next', 'Klättercentret - MoonBoard 2024', { ...AT_FAR, boardType: 'moonboard', layoutId: 3 });
  const matches = { gymName: 'Klättercentret', boards: [NEXT, FAR] };

  it('leads with that gym and what fits, then its other boards, and heads the rest with the one they’re on', () => {
    const third = board('third', 'Spray', AT_FAR);
    const { gym, own } = build({ matches, gymBoards: [third, FAR], ownBoards: [FAR, GARAGE, KILTER] });
    expect(gym?.name).toBe('Klättercentret');
    expect(uuids(gym?.boards)).toEqual(['next', 'far', 'third']);
    expect(gym?.boards.some(({ isCurrent }) => isCurrent)).toBe(false);
    expect(own.map(({ board: { uuid }, isCurrent }) => [uuid, isCurrent])).toEqual([
      ['kilter', true],
      ['garage', false],
    ]);
  });

  it('has them before that gym’s list is there, and with no gym at all', () => {
    expect(uuids(build({ matches, gymBoards: undefined, isGymLoading: true }).gym?.boards)).toEqual(['next', 'far']);
    const { gym } = build({ matches: { gymName: null, boards: [GARAGE] }, gymBoards: undefined });
    expect(gym).toMatchObject({ name: null });
    expect(uuids(gym?.boards)).toEqual(['garage']);
  });

  it('describes them for the card as the sheet does, at the angle a switch sets', () => {
    const described = describeGymBoards([NEXT, FAR], { far: 55 });
    expect(described.map(({ name, place, angle, isCurrent }) => [name, place, angle, isCurrent])).toEqual([
      ['MoonBoard 2024', null, '40°', false],
      ['The far one', null, '55°', false],
    ]);
  });
});
