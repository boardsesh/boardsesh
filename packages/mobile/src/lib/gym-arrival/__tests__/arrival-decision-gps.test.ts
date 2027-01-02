// The position rows of the table: a box with no serial, and no box at all.
import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { QuickstartRow } from '../../../components/board-discovery/quickstart-scan-rows';
import { decideArrival, type ArrivalDecision, type NearbyGym } from '../arrival-decision';
import { placeOfActiveBoard } from '../arrival-place';
import { GYM_A, GYM_B, heardBoard, heardMoonBoard, NO_GYM, testBoard } from './arrival-test-boards';

const GYM_C = { gymUuid: 'gym-c', gymName: 'Charlie', latitude: 51.5145, longitude: -0.1 };
const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
const kilterAtB = testBoard('b1', GYM_B);
const moonAtB = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const moonAtC = testBoard('moon-c', GYM_C, { boardType: 'moonboard' });
const homeMoon = testBoard('home-moon', { ...NO_GYM, latitude: 51.5136, longitude: -0.1 }, { boardType: 'moonboard' });

const near = (gym: typeof GYM_A, boards: UserBoard[], overrides: Partial<NearbyGym> = {}): NearbyGym => ({
  ...gym,
  boards,
  distanceMeters: 40,
  isFullList: true,
  ...overrides,
});

function decide({
  heard = [],
  gyms,
  otherBoards = [],
  possibleBoards = [],
  activeBoard = mine,
}: {
  heard?: QuickstartRow[];
  gyms: NearbyGym[];
  otherBoards?: UserBoard[];
  possibleBoards?: UserBoard[];
  activeBoard?: UserBoard;
}): ArrivalDecision {
  return decideArrival({
    session: 'none',
    link: 'none',
    activeBoard,
    activePlace: placeOfActiveBoard(activeBoard, []),
    evidence: { heard, gps: { accuracyMeters: 30, ageMs: 0, gyms, otherBoards, possibleBoards }, wifi: null },
    visit: null,
    undone: [],
    pickedThisOpening: false,
    climbsListTouched: false,
  });
}

describe('a box with no serial', () => {
  const heard = [heardMoonBoard];

  it('is the only board of its type in reach: switch', () => {
    expect(decide({ heard, gyms: [near(GYM_B, [kilterAtB, moonAtB])] })).toMatchObject({
      outcome: 'switch',
      board: moonAtB,
      evidence: 'box_and_gps',
    });
  });

  it('is the only one although a second gym is in reach: switch', () => {
    const other = near(GYM_C, [testBoard('tension-c', GYM_C, { boardType: 'tension' })], { distanceMeters: 20 });
    expect(decide({ heard, gyms: [other, near(GYM_B, [moonAtB])] })).toMatchObject({
      outcome: 'switch',
      place: { gymUuid: 'gym-b' },
    });
  });

  it('fits a board at each of two gyms: ask', () => {
    expect(decide({ heard, gyms: [near(GYM_B, [moonAtB]), near(GYM_C, [moonAtC])] })).toMatchObject({
      outcome: 'ask',
      boards: [moonAtB, moonAtC],
    });
  });

  it.each([
    ['its own gym', [near(GYM_B, [moonAtB], { isFullList: false })]],
    ['the other gym in reach', [near(GYM_B, [moonAtB]), near(GYM_C, [], { isFullList: false })]],
  ])('is a card while the list of %s is not known in full', (_name, gyms) => {
    expect(decide({ heard, gyms })).toMatchObject({ outcome: 'card', boards: [moonAtB] });
  });

  it('is a card beside a home wall of the same type, and a switch beside one of another', () => {
    const gyms = [near(GYM_B, [moonAtB])];
    expect(decide({ heard, gyms, otherBoards: [homeMoon] })).toMatchObject({ outcome: 'card' });
    const homeKilter = testBoard('home-kilter', { ...NO_GYM, latitude: 51.5136, longitude: -0.1 });
    expect(decide({ heard, gyms, otherBoards: [homeKilter] })).toMatchObject({ outcome: 'switch' });
  });

  it('is a card when it may be a board that isn’t offered, if that one has its type', () => {
    const gyms = [near(GYM_B, [moonAtB])];
    const unplacedMoon = testBoard('unplaced-moon', NO_GYM, { boardType: 'moonboard' });
    expect(decide({ heard, gyms, possibleBoards: [unplacedMoon] })).toMatchObject({
      outcome: 'card',
      boards: [moonAtB],
    });
    expect(decide({ heard, gyms, possibleBoards: [testBoard('unplaced-kilter', NO_GYM)] })).toMatchObject({
      outcome: 'switch',
    });
  });

  it('is nothing at a home wall alone', () => {
    expect(decide({ heard, gyms: [], otherBoards: [homeMoon] })).toMatchObject({ reason: 'nothing_found' });
  });

  it('leaves the climber on a MoonBoard at home beside a gym that has one too', () => {
    const activeBoard = { ...homeMoon, latitude: 51.5117 };
    expect(decide({ activeBoard, heard, gyms: [near(GYM_B, [moonAtB])], otherBoards: [activeBoard] })).toMatchObject({
      outcome: 'card',
    });
  });

  it('is a card at most with the active board’s gym in reach as well', () => {
    expect(decide({ heard, gyms: [near(GYM_B, [moonAtB]), near(GYM_A, [mine])] })).toMatchObject({ outcome: 'card' });
    const moonAtA = testBoard('moon-a', GYM_A, { boardType: 'moonboard' });
    expect(decide({ heard, gyms: [near(GYM_B, [moonAtB]), near(GYM_A, [mine, moonAtA])] })).toMatchObject({
      outcome: 'card',
      place: { gymUuid: 'gym-a' },
    });
  });
});

describe('a board heard by its serial', () => {
  it('needs nothing of the climber’s other boards', () => {
    const gyms = [near(GYM_B, [kilterAtB])];
    const possibleBoards = [testBoard('unplaced', NO_GYM)];
    expect(decide({ heard: [heardBoard(kilterAtB)], gyms, possibleBoards })).toMatchObject({ outcome: 'switch' });
  });

  it('needs nothing of a gym list', () => {
    expect(decide({ heard: [heardBoard(kilterAtB)], gyms: [near(GYM_B, [], { isFullList: false })] })).toMatchObject({
      outcome: 'switch',
      evidence: 'serial',
    });
  });

  it('is a card when the position says the climber is still at their own gym', () => {
    expect(decide({ heard: [heardBoard(kilterAtB)], gyms: [near(GYM_A, [mine])] })).toMatchObject({ outcome: 'card' });
  });
});

describe('a position alone', () => {
  it('is a card at the one gym in reach, whatever its list', () => {
    expect(decide({ gyms: [near(GYM_B, [moonAtB])] })).toMatchObject({ outcome: 'card', evidence: 'gps' });
    expect(decide({ gyms: [near(GYM_B, [moonAtB], { isFullList: false })] })).toMatchObject({ outcome: 'card' });
  });

  it('is nothing between two gyms, nor at a home wall', () => {
    expect(decide({ gyms: [near(GYM_B, [moonAtB]), near(GYM_C, [moonAtC])] })).toMatchObject({
      reason: 'nothing_found',
    });
    expect(decide({ gyms: [], otherBoards: [homeMoon] })).toMatchObject({ reason: 'nothing_found' });
  });

  it('is nothing with the climber’s own gym among them, or their own wall', () => {
    expect(decide({ gyms: [near(GYM_B, [moonAtB]), near(GYM_A, [mine])] })).toMatchObject({
      reason: 'at_active_gym',
      place: { gymUuid: 'gym-a' },
    });
    expect(decide({ activeBoard: homeMoon, gyms: [near(GYM_B, [moonAtB])], otherBoards: [homeMoon] })).toMatchObject({
      reason: 'at_active_gym',
    });
  });
});
