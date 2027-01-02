// The Wi-Fi rows of the table: an access point seen at the gym, and a name alone.
import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { QuickstartRow } from '../../../components/board-discovery/quickstart-scan-rows';
import { decideArrival, type ArrivalDecision, type ArrivalWifiGym, type NearbyGym } from '../arrival-decision';
import { placeOfActiveBoard, type ArrivalPlace } from '../arrival-place';
import { GYM_A, GYM_B, heardBoard, heardMoonBoard, NO_GYM, testBoard, trimmed } from './arrival-test-boards';

const GYM_C = { gymUuid: 'gym-c', gymName: 'Charlie', latitude: 51.5145, longitude: -0.1 };
/** Not within 150 m of GYM_B, as GYM_C is. */
const GYM_D = { gymUuid: 'gym-d', gymName: 'Delta', latitude: 51.53, longitude: -0.1 };
const nowhere = { latitude: null, longitude: null };
const mine = testBoard('mine', GYM_A, { serialNumber: '111' });
const kilterAtB = testBoard('b1', GYM_B);
const tensionAtB = testBoard('b2', GYM_B, { boardType: 'tension' });
const moonAtB = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const moonAtC = testBoard('moon-c', GYM_C, { boardType: 'moonboard' });
const unplacedMoon = testBoard('unplaced-moon', NO_GYM, { boardType: 'moonboard' });

type Place = Omit<typeof GYM_B, 'latitude' | 'longitude'> & { latitude: number | null; longitude: number | null };

/** On an access point seen at the gym before, unless the test says otherwise. */
const wifiAt = (place: Place, boards: UserBoard[], overrides: Partial<ArrivalWifiGym> = {}): ArrivalWifiGym => ({
  ...place,
  boards,
  isSurelyHere: true,
  isFullList: true,
  possibleBoards: [],
  isOutOfReach: false,
  ...overrides,
});
const nameOnly = { isSurelyHere: false };
const near = (gym: typeof GYM_A, boards: UserBoard[], overrides: Partial<NearbyGym> = {}): NearbyGym => ({
  ...gym,
  boards,
  distanceMeters: 40,
  isFullList: true,
  isSurelyHere: true,
  ...overrides,
});

function decide({
  wifi,
  heard = [],
  gyms,
  activeBoard = mine,
  activePlace = placeOfActiveBoard(activeBoard, []),
}: {
  wifi: ArrivalWifiGym;
  heard?: QuickstartRow[];
  /** Undefined: no position was read. */
  gyms?: NearbyGym[];
  activeBoard?: UserBoard;
  activePlace?: ArrivalPlace | null;
}): ArrivalDecision {
  return decideArrival({
    session: 'none',
    link: 'none',
    activeBoard,
    activePlace,
    evidence: {
      heard,
      gps: gyms ? { accuracyMeters: 30, ageMs: 0, gyms, otherBoards: [], possibleBoards: [] } : null,
      wifi,
    },
    visit: null,
    undone: [],
    pickedThisOpening: false,
    climbsListTouched: false,
  });
}

describe('an access point seen at the gym', () => {
  it('switches to a gym’s only board, and asks between several', () => {
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB]) })).toMatchObject({
      outcome: 'switch',
      board: kilterAtB,
      evidence: 'wifi',
      place: { gymUuid: 'gym-b' },
    });
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB, tensionAtB]) })).toMatchObject({ outcome: 'ask' });
  });

  it('narrows the boards by a box with no serial', () => {
    const wifi = wifiAt(GYM_B, [kilterAtB, moonAtB]);
    expect(decide({ wifi, heard: [heardMoonBoard] })).toMatchObject({ outcome: 'switch', board: moonAtB });
  });

  it.each([
    ['of a type the gym doesn’t list', wifiAt(GYM_B, [kilterAtB]), [kilterAtB]],
    [
      'that may be another board of the climber’s',
      wifiAt(GYM_B, [moonAtB], { possibleBoards: [unplacedMoon] }),
      [moonAtB],
    ],
  ])('is a card with a box %s', (_name, wifi, boards) => {
    expect(decide({ wifi, heard: [heardMoonBoard] })).toMatchObject({ outcome: 'card', boards });
  });

  it('is not held back by such a board when no box was heard', () => {
    const wifi = wifiAt(GYM_B, [moonAtB], { possibleBoards: [unplacedMoon] });
    expect(decide({ wifi })).toMatchObject({ outcome: 'switch' });
  });

  it('asks when a position puts a second gym with such a board in reach', () => {
    const wifi = wifiAt(GYM_B, [moonAtB]);
    const gyms = [near(GYM_B, [moonAtB]), near(GYM_C, [moonAtC])];
    expect(decide({ wifi, heard: [heardMoonBoard], gyms })).toMatchObject({
      outcome: 'ask',
      boards: [moonAtB, moonAtC],
      place: { gymUuid: 'gym-b' },
    });
    const unread = [near(GYM_B, [moonAtB]), near(GYM_C, [], { isFullList: false })];
    expect(decide({ wifi, heard: [heardMoonBoard], gyms: unread })).toMatchObject({ outcome: 'card' });
  });

  it('is a card at a gym that lists nothing to this climber', () => {
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB], { isFullList: false }) })).toMatchObject({ outcome: 'card' });
  });

  it('is a card with the active board’s gym in reach, and with no position for the gym', () => {
    const wifi = wifiAt(GYM_B, [kilterAtB]);
    expect(decide({ wifi, gyms: [near(GYM_A, [mine])] })).toMatchObject({ outcome: 'card' });
    expect(decide({ wifi: wifiAt({ ...GYM_B, ...nowhere }, [kilterAtB]) })).toMatchObject({ outcome: 'card' });
  });

  it('makes a board heard by its serial at another gym a card, and a question too', () => {
    const atD = testBoard('kilter-d', GYM_D);
    const secondAtD = testBoard('kilter-d2', GYM_D);
    const wifi = wifiAt(GYM_B, [kilterAtB]);
    const heard = [heardBoard(atD)];
    expect(decide({ wifi, heard })).toMatchObject({ outcome: 'card', boards: [atD], evidence: 'serial' });
    expect(decide({ wifi, heard: [...heard, heardBoard(secondAtD)] })).toMatchObject({ outcome: 'card' });
    expect(decide({ wifi: wifiAt({ ...GYM_B, ...nowhere }, [kilterAtB]), heard })).toMatchObject({ outcome: 'card' });
  });

  it.each([
    ['a name alone', wifiAt(GYM_B, [kilterAtB], nameOnly)],
    ['a position says it isn’t that gym', wifiAt(GYM_B, [kilterAtB], { isOutOfReach: true })],
    ['it is a duplicate listing of the same gym', wifiAt({ ...GYM_D, gymUuid: 'gym-d2' }, [moonAtC])],
  ])('leaves that serial its switch when %s', (_name, wifi) => {
    const atD = testBoard('kilter-d', GYM_D);
    expect(decide({ wifi, heard: [heardBoard(atD)] })).toMatchObject({ outcome: 'switch', board: atD });
  });

  it('adds the gym’s board of that type to one heard by its serial', () => {
    const wifi = wifiAt(GYM_B, [kilterAtB, moonAtB]);
    expect(decide({ wifi, heard: [heardBoard(kilterAtB), heardMoonBoard] })).toMatchObject({
      outcome: 'ask',
      boards: [kilterAtB, moonAtB],
      evidence: 'serial',
    });
  });
});

describe('the name alone', () => {
  it('is a card, never a switch or a question', () => {
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB], nameOnly) })).toMatchObject({ outcome: 'card', evidence: 'wifi' });
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB, tensionAtB], nameOnly) })).toMatchObject({ outcome: 'card' });
  });

  it('stays a card with a box the gym may have: another gym of the chain has one too', () => {
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB, moonAtB], nameOnly), heard: [heardMoonBoard] })).toMatchObject({
      outcome: 'card',
      boards: [moonAtB],
    });
  });

  it('leaves it to the box and the position when both are there', () => {
    const wifi = wifiAt(GYM_B, [kilterAtB, moonAtB], nameOnly);
    const heard = [heardMoonBoard];
    expect(decide({ wifi, heard, gyms: [near(GYM_B, [kilterAtB, moonAtB])] })).toMatchObject({
      outcome: 'switch',
      board: moonAtB,
      evidence: 'box_and_gps',
    });
    const unsure = [near(GYM_B, [kilterAtB, moonAtB], { isFullList: false })];
    expect(decide({ wifi, heard, gyms: unsure })).toMatchObject({ outcome: 'card' });
  });

  it('picks one of several gyms in reach, and loses to the only one when it is another', () => {
    const gyms = [near(GYM_B, [kilterAtB]), near(GYM_C, [moonAtC])];
    expect(decide({ wifi: wifiAt(GYM_B, [kilterAtB], nameOnly), gyms })).toMatchObject({
      outcome: 'card',
      place: { gymUuid: 'gym-b' },
    });
    const unplaced = wifiAt({ ...GYM_B, ...nowhere }, [kilterAtB], nameOnly);
    expect(decide({ wifi: unplaced, gyms: [near(GYM_C, [moonAtC])] })).toMatchObject({
      outcome: 'card',
      evidence: 'gps',
      place: { gymUuid: 'gym-c' },
    });
  });

  it('is nothing with the active board’s gym in reach', () => {
    const wifi = wifiAt({ ...GYM_B, ...nowhere }, [kilterAtB], nameOnly);
    expect(decide({ wifi, gyms: [near(GYM_A, [mine]), near(GYM_C, [moonAtC])] })).toMatchObject({
      reason: 'at_active_gym',
    });
  });
});

describe('a position more than 150 m from the gym', () => {
  it.each([true, false])('makes the Wi-Fi nothing, known access point %s', (isSurelyHere) => {
    const wifi = wifiAt(GYM_B, [kilterAtB, moonAtB], { isSurelyHere, isOutOfReach: true });
    expect(decide({ wifi, gyms: [] })).toMatchObject({ outcome: 'none', reason: 'nothing_found', place: null });
    expect(decide({ wifi, heard: [heardMoonBoard], gyms: [near(GYM_C, [moonAtC])] })).toMatchObject({
      outcome: 'switch',
      board: moonAtC,
      evidence: 'box_and_gps',
    });
  });
});

describe('a gym that lists the active board', () => {
  const unplacedMine = testBoard('mine', { ...GYM_B, ...nowhere });
  const elsewhere = { ...placeOfActiveBoard(mine, [])! };

  it.each([
    ['has no position', unplacedMine, undefined],
    ['is a cold start’s copy', trimmed(mine), undefined],
    ['is said to be at another gym', mine, elsewhere],
  ])('is the active board’s gym when that one %s', (_name, activeBoard, activePlace) => {
    for (const isSurelyHere of [true, false]) {
      const wifi = wifiAt({ ...GYM_B, ...nowhere }, [testBoard('mine', GYM_B), moonAtB], { isSurelyHere });
      expect(decide({ wifi, activeBoard, activePlace })).toMatchObject({
        outcome: 'none',
        reason: 'at_active_gym',
        place: { gymUuid: 'gym-b' },
      });
      // Another board there gets the card at most, as at any active gym.
      expect(decide({ wifi, activeBoard, activePlace, heard: [heardMoonBoard] })).toMatchObject({
        outcome: 'card',
        boards: [moonAtB],
      });
    }
  });
});
