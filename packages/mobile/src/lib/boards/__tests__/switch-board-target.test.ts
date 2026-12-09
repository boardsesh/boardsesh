import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { resolveSwitchBoardTarget, type SwitchBoardTarget, type SwitchBoardTargetInput } from '../switch-board-target';

function makeBoard(overrides: Partial<UserBoard>): UserBoard {
  return {
    uuid: 'board',
    slug: 'board',
    ownerId: 'owner-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    name: 'Board',
    isPublic: true,
    isUnlisted: false,
    hideLocation: false,
    isOwned: false,
    angle: 40,
    isAngleAdjustable: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    totalAscents: 0,
    uniqueClimbers: 0,
    followerCount: 0,
    commentCount: 0,
    isFollowedByMe: false,
    canEdit: false,
    ...overrides,
  };
}

// The climber stands at the gym's Kilter Original.
const GYM_KILTER = makeBoard({ uuid: 'gym-kilter', name: 'Pump Station Kilter', gymUuid: 'gym-1' });
const GYM_TENSION = makeBoard({
  uuid: 'gym-tension',
  boardType: 'tension',
  layoutId: 9,
  sizeId: 1,
  setIds: '8,9',
  name: 'Pump Station Tension',
  gymUuid: 'gym-1',
});
const GYM_BOARDS = [GYM_KILTER, GYM_TENSION];

// Boards the climber owns in other buildings.
const HOME_HOMEWALL = makeBoard({
  uuid: 'home-homewall',
  layoutId: 8,
  sizeId: 17,
  setIds: '26,27',
  name: 'Garage wall',
  angle: 30,
  isOwned: true,
});
const HOME_MOONBOARD = makeBoard({
  uuid: 'home-moon',
  boardType: 'moonboard',
  layoutId: 2,
  sizeId: 1,
  setIds: '1',
  name: 'Shed MoonBoard',
  angle: 40,
  isAngleAdjustable: false,
  isOwned: true,
});
// The same model and art as the active board, at home.
const HOME_ORIGINAL = makeBoard({ uuid: 'home-original', name: 'Home Original', angle: 25, isOwned: true });

const TENSION_CLIMB: BoardConfig = { boardName: 'tension', layoutId: 9, sizeId: 1, setIds: '8,9', angle: 35 };
const HOMEWALL_CLIMB: BoardConfig = { boardName: 'kilter', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 55 };
const MOONBOARD_CLIMB: BoardConfig = { boardName: 'moonboard', layoutId: 2, sizeId: 1, setIds: '1', angle: 25 };
const ORIGINAL_CLIMB: BoardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 50 };
const DECOY_CLIMB: BoardConfig = { boardName: 'decoy', layoutId: 1, sizeId: 1, setIds: '1', angle: 40 };

const everyBoardVisible = () => true;

function resolve(overrides: Partial<SwitchBoardTargetInput>): SwitchBoardTarget | null {
  return resolveSwitchBoardTarget({
    climbBoard: TENSION_CLIMB,
    activeBoard: GYM_KILTER,
    gymBoards: GYM_BOARDS,
    ownedBoards: [],
    isBoardVisible: everyBoardVisible,
    ...overrides,
  });
}

describe('resolveSwitchBoardTarget (#8510)', () => {
  it.each<[string, Partial<SwitchBoardTargetInput>, SwitchBoardTarget | null]>([
    [
      'a board at this gym, named by brand as Put on {board} names it',
      { climbBoard: TENSION_CLIMB },
      { via: 'gym', board: GYM_TENSION, name: 'Tension' },
    ],
    [
      'the gym board over an owned board of the same model',
      { climbBoard: TENSION_CLIMB, ownedBoards: [makeBoard({ ...GYM_TENSION, uuid: 'home-tension' })] },
      { via: 'gym', board: GYM_TENSION, name: 'Tension' },
    ],
    [
      'an owned board in another building, by the name the climber gave it',
      { climbBoard: HOMEWALL_CLIMB, ownedBoards: [HOME_HOMEWALL] },
      { via: 'owned', board: HOME_HOMEWALL, name: 'Garage wall' },
    ],
    [
      'a fixed-angle owned board as it is, whatever angle the climb was at',
      { climbBoard: MOONBOARD_CLIMB, ownedBoards: [HOME_MOONBOARD] },
      { via: 'owned', board: HOME_MOONBOARD, name: 'Shed MoonBoard' },
    ],
    [
      'the picker when the owned match has the active board’s art, at any climb angle',
      { climbBoard: ORIGINAL_CLIMB, gymBoards: [GYM_KILTER], ownedBoards: [HOME_ORIGINAL] },
      { via: 'picker', name: 'Kilter Board Original' },
    ],
    [
      'the picker when the only owned match is the active board itself',
      { climbBoard: ORIGINAL_CLIMB, gymBoards: [], ownedBoards: [GYM_KILTER] },
      { via: 'picker', name: 'Kilter Board Original' },
    ],
    [
      'the picker, named by the layout, when no board draws the climb',
      { climbBoard: HOMEWALL_CLIMB, ownedBoards: [HOME_MOONBOARD] },
      { via: 'picker', name: 'Kilter Board Homewall' },
    ],
    [
      'the picker with no gym roster and no owned boards loaded',
      { climbBoard: TENSION_CLIMB, gymBoards: undefined, ownedBoards: undefined },
      { via: 'picker', name: 'Tension' },
    ],
    ['nothing with no board offered', { climbBoard: null }, null],
    ['nothing for a board this build hides', { climbBoard: DECOY_CLIMB, isBoardVisible: () => false }, null],
  ])('%s', (_case, input, expected) => {
    expect(resolve(input)).toEqual(expected);
  });

  it('hides the board before looking anywhere, even one standing at this gym', () => {
    expect(resolve({ climbBoard: TENSION_CLIMB, isBoardVisible: () => false })).toBeNull();
  });

  it('names one of two gym boards of a brand by its own name', () => {
    const secondTension = makeBoard({ ...GYM_TENSION, uuid: 'gym-tension-2', name: 'Pump Station Tension 2' });

    expect(resolve({ climbBoard: TENSION_CLIMB, gymBoards: [GYM_KILTER, GYM_TENSION, secondTension] })).toEqual({
      via: 'gym',
      board: GYM_TENSION,
      name: 'Pump Station Tension',
    });
  });

  it('names an owned board with a blank name by the climb’s board', () => {
    const unnamed = makeBoard({ ...HOME_HOMEWALL, name: '  ' });

    expect(resolve({ climbBoard: HOMEWALL_CLIMB, ownedBoards: [unnamed] })).toEqual({
      via: 'owned',
      board: unnamed,
      name: 'Kilter Board Homewall',
    });
  });

  // The label words come from the caller's catalogue: a spray wall is a
  // Spraywall in every locale, never formatBoardDisplayName's English.
  it('names a spray wall the way the climber’s language does', () => {
    const SPRAY_CLIMB: BoardConfig = { boardName: 'spray', layoutId: 9001, sizeId: 9001, setIds: '1', angle: 40 };
    expect(resolve({ climbBoard: SPRAY_CLIMB, sprayKindLabel: 'Spraywall' })).toEqual({
      via: 'picker',
      name: 'Spraywall',
    });
    const gymSpray = makeBoard({ uuid: 'gym-spray', boardType: 'spray', layoutId: 9001, name: 'The cave' });
    expect(
      resolve({ climbBoard: SPRAY_CLIMB, gymBoards: [GYM_KILTER, gymSpray], sprayKindLabel: 'Spraywall' }),
    ).toEqual({ via: 'gym', board: gymSpray, name: 'Spraywall' });
    // Without the catalogue's word, the English it always had.
    expect(resolve({ climbBoard: SPRAY_CLIMB })).toEqual({ via: 'picker', name: 'Spray wall' });
  });

  it('switches to an owned board with no active board bound', () => {
    expect(
      resolve({ climbBoard: HOMEWALL_CLIMB, activeBoard: null, gymBoards: [], ownedBoards: [HOME_HOMEWALL] }),
    ).toEqual({
      via: 'owned',
      board: HOME_HOMEWALL,
      name: 'Garage wall',
    });
  });
});
