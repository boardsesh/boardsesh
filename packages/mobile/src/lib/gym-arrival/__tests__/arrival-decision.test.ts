import { describe, expect, it } from 'vitest';
import type { QuickstartRow } from '../../../components/board-discovery/quickstart-scan-rows';
import {
  decideArrival,
  type ArrivalDecision,
  type ArrivalGpsEvidence,
  type ArrivalGym,
  type ArrivalInputs,
} from '../arrival-decision';
import { placeOfActiveBoard, placeOfBoard } from '../arrival-place';
import {
  GYM_A,
  GYM_A_DUPLICATE,
  GYM_B,
  heardBoard,
  heardMoonBoard,
  NO_GYM,
  testBoard,
  trimmed,
} from './arrival-test-boards';

const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
const secondAtA = testBoard('second-a', GYM_A, { boardType: 'tension' });
const boardAtB = testBoard('b1', GYM_B);
const secondAtB = testBoard('b2', GYM_B, { boardType: 'tension' });
const moonAtB = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const secondMoonAtB = testBoard('moon-b2', GYM_B, { boardType: 'moonboard' });

const gymB = (...boards: ArrivalGym['boards'][number][]): ArrivalGym => ({ ...GYM_B, boards });
const gps = (
  gym: ArrivalGym,
  overrides: Partial<ArrivalGpsEvidence> = {},
  distanceMeters = 60,
): ArrivalGpsEvidence => ({
  accuracyMeters: 20,
  ageMs: 2_000,
  gyms: [{ ...gym, distanceMeters, isFullList: true, isSurelyHere: true }],
  otherBoards: [],
  possibleBoards: [],
  ...overrides,
});

type Overrides = Partial<Omit<ArrivalInputs, 'evidence'>> & {
  heard?: QuickstartRow[];
  gps?: ArrivalGpsEvidence;
  wifi?: ArrivalGym;
};

function decide({ heard = [], gps: position, wifi, ...overrides }: Overrides): ArrivalDecision {
  const activeBoard = overrides.activeBoard === undefined ? mine : overrides.activeBoard;
  return decideArrival({
    session: 'none',
    link: 'none',
    activeBoard,
    activePlace: placeOfActiveBoard(activeBoard, []),
    evidence: { heard, gps: position ?? null, wifi: wifi ?? null },
    visit: null,
    undone: [],
    pickedThisOpening: false,
    climbsListTouched: false,
    ...overrides,
  });
}

const visitAt = (board = boardAtB, silencedBy: 'dismissed' | 'picked' | null = 'dismissed') => ({
  place: placeOfBoard(board),
  lastDetectedAt: 0,
  silencedBy,
  reported: null,
});

describe('active board heard: stay', () => {
  it.each([
    ['alone', [heardBoard(mine)]],
    ['with another gym’s board louder', [heardBoard(boardAtB), heardBoard(mine)]],
    ['as a private stub, by its serial and type', [heardBoard(testBoard('', NO_GYM, { serialNumber: '111' }))]],
  ])('%s', (_name, heard) => {
    expect(decide({ heard })).toEqual({ outcome: 'none', reason: 'active_board_heard', place: placeOfBoard(mine) });
  });

  it('does not take the same serial on another board type for it', () => {
    const otherType = testBoard('', NO_GYM, { serialNumber: '111', boardType: 'tension' });
    expect(decide({ heard: [heardBoard(otherType)] })).toMatchObject({ reason: 'nothing_found' });
  });
});

describe('at the active board’s gym, or within 150 m of it: card at most', () => {
  it('gives another board there the card', () => {
    expect(decide({ heard: [heardBoard(secondAtA)] })).toMatchObject({ outcome: 'card', boards: [secondAtA] });
  });

  it('reads a duplicate listing 90 m away as the same gym', () => {
    const atDuplicate = testBoard('dup', GYM_A_DUPLICATE, { boardType: 'tension' });
    expect(decide({ heard: [heardBoard(atDuplicate)] })).toMatchObject({ outcome: 'card', boards: [atDuplicate] });
  });

  it('keeps to this gym’s boards when one from elsewhere carries in', () => {
    expect(decide({ heard: [heardBoard(boardAtB), heardBoard(secondAtA)] })).toMatchObject({
      outcome: 'card',
      boards: [secondAtA],
    });
  });

  it('stays quiet beside a box of the active board’s own type that says no serial', () => {
    const myMoonBoard = testBoard('moon-a', GYM_A, { boardType: 'moonboard' });
    expect(decide({ activeBoard: myMoonBoard, heard: [heardMoonBoard, heardBoard(secondAtA)] })).toMatchObject({
      outcome: 'none',
      reason: 'at_active_gym',
    });
  });

  it('says nothing when only the position or the Wi-Fi puts the climber there', () => {
    const gymA = { ...GYM_A, boards: [mine, secondAtA] };
    expect(decide({ gps: gps(gymA) })).toMatchObject({ outcome: 'none', reason: 'at_active_gym' });
    expect(decide({ wifi: gymA })).toMatchObject({ outcome: 'none', reason: 'at_active_gym' });
  });
});

describe('one board heard elsewhere: switch', () => {
  it('by its serial', () => {
    expect(decide({ heard: [heardBoard(boardAtB)] })).toEqual({
      outcome: 'switch',
      board: boardAtB,
      evidence: 'serial',
      place: placeOfBoard(boardAtB),
    });
  });

  it('by a box this phone has used', () => {
    expect(decide({ heard: [heardBoard(boardAtB, 'device_id')] })).toMatchObject({
      outcome: 'switch',
      evidence: 'known_box',
    });
  });

  it('beside boxes nobody can name', () => {
    const unsaved: QuickstartRow = {
      kind: 'unknown_setup',
      key: 'unknown_setup:tension',
      boardType: 'tension',
      rssi: -40,
      serials: ['999'],
      serialLessBoxCount: 0,
    };
    expect(decide({ heard: [unsaved, heardMoonBoard, heardBoard(boardAtB)] })).toMatchObject({ outcome: 'switch' });
  });

  it('only shows the card for a wall at no gym', () => {
    expect(decide({ heard: [heardBoard(testBoard('home', NO_GYM))] })).toMatchObject({ outcome: 'card' });
  });

  it('only shows the card with no active board', () => {
    expect(decide({ activeBoard: null, heard: [heardBoard(boardAtB)] })).toMatchObject({ outcome: 'card' });
  });

  it('leaves a climber’s home wall for the gym they are at, when the wall says where it is', () => {
    const homeWall = testBoard('home', { ...GYM_A, gymUuid: null, gymName: null });
    expect(decide({ activeBoard: homeWall, heard: [heardBoard(boardAtB)] })).toMatchObject({ outcome: 'switch' });
  });
});

describe('both places need a position, more than 150 m apart: otherwise a card at most', () => {
  const noPosition = { latitude: null, longitude: null };
  const mineNowhere = testBoard('mine', { ...GYM_A, ...noPosition });
  const atBNowhere = testBoard('b1', { ...GYM_B, ...noPosition });
  const secondAtBNowhere = testBoard('b2', { ...GYM_B, ...noPosition }, { boardType: 'tension' });

  it.each([
    ['the active board’s gym has none', mineNowhere, [heardBoard(boardAtB)]],
    ['the gym found has none', mine, [heardBoard(atBNowhere)]],
    ['neither has one', mineNowhere, [heardBoard(atBNowhere)]],
    ['a home wall has none', testBoard('home', NO_GYM), [heardBoard(boardAtB)]],
    ['several boards fit', mine, [heardBoard(atBNowhere), heardBoard(secondAtBNowhere)]],
  ])('%s', (_name, activeBoard, heard) => {
    expect(decide({ activeBoard, heard })).toMatchObject({ outcome: 'card' });
  });

  it('counts the gym’s position, not where its Wi-Fi was found', () => {
    expect(decide({ wifi: { ...gymB(boardAtB), ...noPosition } })).toMatchObject({ outcome: 'card' });
  });
});

describe('a switch the climber undid: a card at most', () => {
  const undone = [{ gymUuid: 'gym-b', boardUuid: 'b1' }];

  it('for that board, alone or among others', () => {
    expect(decide({ heard: [heardBoard(boardAtB)], undone })).toMatchObject({ outcome: 'card', boards: [boardAtB] });
    expect(decide({ heard: [heardBoard(boardAtB), heardBoard(secondAtB)], undone })).toMatchObject({ outcome: 'card' });
  });

  it('not for another board there, nor for the board at another gym', () => {
    expect(decide({ heard: [heardBoard(secondAtB)], undone })).toMatchObject({ outcome: 'switch' });
    expect(decide({ heard: [heardBoard(boardAtB)], undone: [{ gymUuid: 'gym-c', boardUuid: 'b1' }] })).toMatchObject({
      outcome: 'switch',
    });
  });
});

describe('the trimmed active board of a cold start', () => {
  it('never concludes another gym from it', () => {
    expect(decide({ activeBoard: trimmed(mine), heard: [heardBoard(boardAtB)] })).toMatchObject({ outcome: 'card' });
  });

  it('switches once the climber’s own list says where it is', () => {
    const activeBoard = trimmed(mine);
    expect(
      decide({ activeBoard, activePlace: placeOfActiveBoard(activeBoard, [mine]), heard: [heardBoard(boardAtB)] }),
    ).toMatchObject({ outcome: 'switch' });
  });

  it('says nothing while it is still read from storage', () => {
    expect(
      decideArrival({
        session: 'none',
        link: 'none',
        activeBoard: undefined,
        activePlace: null,
        evidence: { heard: [heardBoard(boardAtB)], gps: null, wifi: null },
        visit: null,
        undone: [],
        pickedThisOpening: false,
        climbsListTouched: false,
      }),
    ).toMatchObject({ outcome: 'none', reason: 'board_loading' });
  });
});

describe('a box with no serial, and a position', () => {
  it('switches to the gym’s only board of that type', () => {
    expect(decide({ heard: [heardMoonBoard], gps: gps(gymB(boardAtB, moonAtB)) })).toMatchObject({
      outcome: 'switch',
      board: moonAtB,
      evidence: 'box_and_gps',
      place: { gymUuid: 'gym-b' },
    });
  });

  it('asks when the gym has two of that type', () => {
    expect(decide({ heard: [heardMoonBoard], gps: gps(gymB(moonAtB, secondMoonAtB)) })).toMatchObject({
      outcome: 'ask',
      boards: [moonAtB, secondMoonAtB],
    });
  });

  it.each([
    ['no position', undefined],
    ['worse than 100 m', gps(gymB(moonAtB), { accuracyMeters: 101 })],
    ['no accuracy', gps(gymB(moonAtB), { accuracyMeters: null })],
    ['from before the trip', gps(gymB(moonAtB), { ageMs: 15 * 60_000 })],
    ['more than 150 m from the gym', gps(gymB(moonAtB), {}, 151)],
  ])('finds nothing with %s', (_name, position) => {
    expect(decide({ heard: [heardMoonBoard], gps: position })).toMatchObject({
      outcome: 'none',
      reason: 'nothing_found',
    });
  });

  it('accepts exactly 100 m of accuracy and 150 m of distance', () => {
    expect(decide({ heard: [heardMoonBoard], gps: gps(gymB(moonAtB), { accuracyMeters: 100 }, 150) })).toMatchObject({
      outcome: 'switch',
    });
  });

  it('joins a board heard by serial at the same gym: two boards fit, so it asks', () => {
    expect(decide({ heard: [heardBoard(boardAtB), heardMoonBoard], gps: gps(gymB(boardAtB, moonAtB)) })).toMatchObject({
      outcome: 'ask',
      boards: [boardAtB, moonAtB],
    });
  });
});

describe('several boards fit: ask', () => {
  it('asks which of two boards at the gym', () => {
    expect(decide({ heard: [heardBoard(boardAtB), heardBoard(secondAtB)] })).toMatchObject({
      outcome: 'ask',
      boards: [boardAtB, secondAtB],
      place: { gymUuid: 'gym-b' },
    });
  });

  it('counts a board heard twice once', () => {
    expect(decide({ heard: [heardBoard(boardAtB), heardBoard(boardAtB, 'device_id')] })).toMatchObject({
      outcome: 'switch',
    });
  });
});

describe('a position alone: card only', () => {
  it('never switches, even to a gym’s only board', () => {
    expect(decide({ gps: gps(gymB(boardAtB)) })).toMatchObject({ outcome: 'card', evidence: 'gps' });
  });

  it('says nothing about a gym with no boards', () => {
    expect(decide({ gps: gps(gymB()) })).toMatchObject({ outcome: 'none', reason: 'nothing_found' });
  });
});

describe('the gym’s Wi-Fi', () => {
  it('switches to a gym’s only board, asks between several, and narrows by the box heard', () => {
    expect(decide({ wifi: gymB(boardAtB) })).toMatchObject({ outcome: 'switch', evidence: 'wifi' });
    expect(decide({ wifi: gymB(boardAtB, moonAtB) })).toMatchObject({ outcome: 'ask' });
    expect(decide({ wifi: gymB(boardAtB, moonAtB), heard: [heardMoonBoard] })).toMatchObject({
      outcome: 'switch',
      board: moonAtB,
    });
  });

  it('gives way to a board heard at another gym', () => {
    const boardAtC = testBoard('c1', { gymUuid: 'gym-c', gymName: 'Charlie', latitude: 51.53, longitude: -0.1 });
    expect(decide({ wifi: gymB(boardAtB), heard: [heardBoard(boardAtC)] })).toMatchObject({
      outcome: 'switch',
      board: boardAtC,
      evidence: 'serial',
    });
  });

  it.each([
    ['a duplicate listing of the active board’s gym', { wifi: { ...GYM_A_DUPLICATE, boards: [boardAtB] } }],
    ['a switch undone there', { wifi: gymB(boardAtB), undone: [{ gymUuid: 'gym-b', boardUuid: 'b1' }] }],
    ['a list already in use', { wifi: gymB(boardAtB), climbsListTouched: true }],
  ] satisfies [string, Overrides][])('gives a card at most for %s', (_name, overrides) => {
    expect(decide(overrides)).toMatchObject({ outcome: 'card', boards: [boardAtB], evidence: 'wifi' });
  });

  it('says only where the climber is, at a gym with no boards they may see', () => {
    expect(decide({ wifi: gymB() })).toMatchObject({
      outcome: 'none',
      reason: 'nothing_found',
      place: { gymUuid: 'gym-b' },
    });
  });
});

describe('a private board’s stub: nothing', () => {
  const stub = testBoard('', GYM_B, { serialNumber: '222' });

  it('alone', () => {
    expect(decide({ heard: [heardBoard(stub)] })).toEqual({ outcome: 'none', reason: 'nothing_found', place: null });
  });

  it('beside a board that can be opened', () => {
    expect(decide({ heard: [heardBoard(stub), heardBoard(boardAtB)] })).toMatchObject({
      outcome: 'switch',
      board: boardAtB,
    });
  });
});

describe('default 1: what the climber said holds for the visit', () => {
  it.each(['dismissed', 'picked'] as const)('shows nothing at a gym whose visit was %s', (silencedBy) => {
    expect(decide({ heard: [heardBoard(boardAtB)], visit: visitAt(boardAtB, silencedBy) })).toMatchObject({
      outcome: 'none',
      reason: 'silenced',
      place: { gymUuid: 'gym-b' },
    });
  });

  it('speaks up at another gym, and on a visit where nothing was said', () => {
    expect(decide({ heard: [heardBoard(boardAtB)], visit: visitAt(mine) })).toMatchObject({ outcome: 'switch' });
    expect(decide({ heard: [heardBoard(boardAtB)], visit: visitAt(boardAtB, null) })).toMatchObject({
      outcome: 'switch',
    });
  });

  it('leaves a board the climber just picked alone, and says where they are', () => {
    expect(decide({ heard: [heardBoard(boardAtB)], pickedThisOpening: true })).toMatchObject({
      outcome: 'none',
      reason: 'picked',
      place: { gymUuid: 'gym-b' },
    });
  });
});

describe('default 4: a Climbs list already in use', () => {
  it('gets the card instead of a switch or a question', () => {
    expect(decide({ heard: [heardBoard(boardAtB)], climbsListTouched: true })).toMatchObject({ outcome: 'card' });
    expect(decide({ heard: [heardBoard(boardAtB), heardBoard(secondAtB)], climbsListTouched: true })).toMatchObject({
      outcome: 'card',
      boards: [boardAtB, secondAtB],
    });
  });
});

describe('default 5: never during a session or a board link', () => {
  it.each([
    ['a session', { session: 'active' }, 'session'],
    ['a stored session not checked yet', { session: 'unsettled' }, 'session'],
    ['a connected board', { link: 'connected' }, 'linked'],
    ['a connect on its way', { link: 'connecting' }, 'linked'],
  ] as const)('%s', (_name, overrides, reason) => {
    expect(decide({ heard: [heardBoard(boardAtB)], ...overrides })).toEqual({ outcome: 'none', reason, place: null });
  });
});
