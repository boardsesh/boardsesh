import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';

const server = vi.hoisted(() => ({ search: vi.fn(), request: vi.fn() }));
vi.mock('../../graphql/search-boards-request', () => ({ requestSearchBoards: server.search }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: server.request }) }));
vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => () => true }));

import { gpsEvidenceFrom, MAX_GYM_LISTS, requestSurroundings } from '../arrival-gyms';
import { decideArrival } from '../arrival-decision';
import { placeOfActiveBoard } from '../arrival-place';
import { GYM_A, GYM_B, heardMoonBoard, NO_GYM, testBoard, trimmed } from './arrival-test-boards';

const here = { latitude: 51.5136, longitude: -0.1 };
const fix = { ...here, accuracyMeters: 20, ageMs: 0, receivedAtMs: 0 };
const moon = testBoard('moon-b', GYM_B, { boardType: 'moonboard' });
const hiddenPlace = testBoard('hidden-place', GYM_B, { boardType: 'moonboard' });
/** What `gymBoards` gives: no position. */
const asListed = ({ latitude: _latitude, longitude: _longitude, ...board }: UserBoard) => board;

const find = (signal = new AbortController().signal) => requestSurroundings(new QueryClient(), here, signal);
const finds = (boards: UserBoard[], hasMore = false) =>
  server.search.mockResolvedValue({ searchBoards: { boards, hasMore, totalCount: boards.length } });
const lists = (boards: unknown[]) => server.request.mockResolvedValue({ gymBoards: boards });

beforeEach(() => {
  server.search.mockReset();
  server.request.mockReset();
  lists([]);
});

describe('requestSurroundings', () => {
  it('asks for 150 m around, and for nothing about the climber or the box', async () => {
    finds([]);
    await find();
    expect(server.search.mock.calls[0]?.[0]).toEqual({ ...here, radiusKm: 0.15, limit: 50 });
    expect(server.request).not.toHaveBeenCalled();
  });

  it('adds a board the search left out, with the gym’s position', async () => {
    finds([moon]);
    lists([asListed(moon), asListed(hiddenPlace)]);
    const { gyms } = await find();
    expect(gyms).toMatchObject([{ gymUuid: 'gym-b', isFullList: true }]);
    expect(gyms[0]?.boards.map((board) => [board.uuid, board.latitude])).toEqual([
      ['moon-b', GYM_B.latitude],
      ['hidden-place', GYM_B.latitude],
    ]);
  });

  it.each([
    ['fails', () => server.request.mockRejectedValue(new Error('503'))],
    ['may not be read, which answers with nothing', () => lists([])],
    ['lacks a board the search found', () => lists([asListed(hiddenPlace)])],
  ])('does not call a list whole that %s, and keeps what the search found', async (_name, arrange) => {
    finds([moon]);
    arrange();
    const { gyms } = await find();
    expect(gyms[0]?.isFullList).toBe(false);
    expect(gyms[0]?.boards).toContainEqual(moon);
  });

  it('calls no list whole when the search had more to give', async () => {
    finds([moon], true);
    lists([asListed(moon)]);
    expect((await find()).gyms[0]?.isFullList).toBe(false);
  });

  it('reads the nearest few gyms’ lists and trusts no other', async () => {
    const boards = Array.from({ length: MAX_GYM_LISTS + 1 }, (_, index) =>
      testBoard(`m${index}`, { ...GYM_B, gymUuid: `gym-${index}` }),
    );
    finds(boards);
    server.request.mockImplementation(async (_document: string, { gymUuid }: { gymUuid: string }) => ({
      gymBoards: boards.filter((board) => board.gymUuid === gymUuid).map(asListed),
    }));
    const { gyms } = await find();
    expect(server.request).toHaveBeenCalledTimes(MAX_GYM_LISTS);
    expect(gyms.map((gym) => gym.isFullList)).toEqual([true, true, true, true, false]);
  });

  it('asks for no list once called off', async () => {
    const controller = new AbortController();
    server.search.mockImplementation(async () => {
      controller.abort();
      return { searchBoards: { boards: [moon], hasMore: false } };
    });
    await find(controller.signal);
    expect(server.request).not.toHaveBeenCalled();
  });
});

describe('gpsEvidenceFrom', () => {
  const gyms = [{ ...GYM_B, boards: [moon], isFullList: true }];
  const visible = () => true;

  it('counts a private board of the climber’s own at the gym', () => {
    const privateMoon = testBoard('private-moon', GYM_B, { boardType: 'moonboard', isPublic: false });
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [moon, privateMoon], visible);
    expect(evidence.gyms[0]?.boards).toEqual([moon, privateMoon]);
    expect(evidence.otherBoards).toEqual([]);
  });

  it('knows a home wall in reach, and one it can’t place as one the box may be', () => {
    const atHome = testBoard('home', { ...NO_GYM, ...here });
    const faraway = testBoard('far', { ...NO_GYM, latitude: 51.6012, longitude: -0.1 });
    const unplaced = testBoard('unplaced', NO_GYM);
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [atHome, faraway, unplaced], visible);
    expect(evidence.otherBoards).toEqual([atHome]);
    expect(evidence.possibleBoards).toEqual([atHome, unplaced]);
  });

  it.each([
    // 51.5136 is where the climber is. 0.01 of a degree north is 1,112 m.
    ['rounded, 712 m off', { latitude: 51.52, longitude: -0.1 }, true],
    ['exact, 712 m off', { latitude: 51.52, longitude: -0.1001 }, false],
    ['rounded, 1,824 m off', { latitude: 51.53, longitude: -0.1 }, false],
    ['rounded, with no longitude', { latitude: 51.53, longitude: null }, true],
  ])('reads a pin %s', (_name, pin, mayBeHere) => {
    const home = testBoard('home', { ...NO_GYM, ...pin });
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [home], visible);
    expect(evidence.otherBoards).toEqual([]);
    expect(evidence.possibleBoards).toEqual(mayBeHere ? [home] : []);
  });

  it('places the board the climber is on by its fullest copy', () => {
    const active = testBoard('active', GYM_A, { boardType: 'moonboard' });
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, fix, [active, trimmed(active)], visible);
    expect(evidence.possibleBoards).toEqual([]);
    expect(gpsEvidenceFrom({ gyms, gymless: [] }, fix, [trimmed(active)], visible).possibleBoards).toHaveLength(1);
  });

  it('counts a board a flag hides at the gym, and doesn’t offer it', () => {
    const both = [{ ...GYM_B, boards: [moon, hiddenPlace], isFullList: true }];
    const evidence = gpsEvidenceFrom({ gyms: both, gymless: [] }, fix, [], (board) => board.uuid === moon.uuid);
    expect(evidence.gyms[0]?.boards).toEqual([moon]);
    expect(evidence.possibleBoards).toEqual([hiddenPlace]);
  });

  it('measures from where the climber is now', () => {
    const evidence = gpsEvidenceFrom({ gyms, gymless: [] }, { ...fix, latitude: 51.5155 }, [], visible);
    expect(evidence.gyms[0]?.distanceMeters).toBeGreaterThan(200);
  });
});

describe('a MoonBoard box near home, beside a gym that lists one MoonBoard', () => {
  // The climber's active board is at a gym across town, and this phone has never
  // connected to the box at home.
  const active = testBoard('mine', GYM_A, { serialNumber: '111' });
  const decideWith = (home: UserBoard, isBoardVisible: (board: UserBoard) => boolean = () => true) =>
    decideArrival({
      session: 'none',
      link: 'none',
      activeBoard: active,
      activePlace: placeOfActiveBoard(active, [active, home]),
      evidence: {
        heard: [heardMoonBoard],
        gps: gpsEvidenceFrom(
          { gyms: [{ ...GYM_B, boards: [moon], isFullList: true }], gymless: [] },
          fix,
          [active, home, active],
          isBoardVisible,
        ),
        wifi: null,
      },
      visit: null,
      undone: [],
      pickedThisOpening: false,
      climbsListTouched: false,
    });
  const homeAt = (pin: { latitude: number | null; longitude: number | null }, boardType = 'moonboard') =>
    testBoard('home', { ...NO_GYM, ...pin }, { boardType });

  it.each([
    ['no position', { latitude: null, longitude: null }],
    ['a rounded position that could be here', { latitude: 51.52, longitude: -0.1 }],
    ['a position in reach', here],
  ])('is a card with %s for the home board', (_name, pin) => {
    expect(decideWith(homeAt(pin))).toMatchObject({ outcome: 'card', boards: [moon] });
  });

  it('is a card with the home wall at a gym of its own that isn’t in reach', () => {
    const home = testBoard('home', { ...NO_GYM, gymUuid: 'gym-home', gymName: 'Home' }, { boardType: 'moonboard' });
    expect(decideWith(home)).toMatchObject({ outcome: 'card' });
  });

  it('is a switch with a home board that is surely elsewhere, or of another type', () => {
    expect(decideWith(homeAt({ latitude: 51.6, longitude: -0.1 }))).toMatchObject({ outcome: 'switch', board: moon });
    expect(decideWith(homeAt({ latitude: null, longitude: null }, 'kilter'))).toMatchObject({ outcome: 'switch' });
  });
});

describe('a MoonBoard box near a place with one MoonBoard', () => {
  const active = testBoard('mine', GYM_A, { serialNumber: '111' });
  const roundedPin = { latitude: 51.51, longitude: -0.1 };
  // 133 m from the rounded pin, which may stand for a wall up to 800 m from it.
  const nearPin = { ...fix, latitude: 51.5112 };
  // Two kilometres away, so nothing here is about the active board's own place.
  const farActive = { ...active, latitude: 51.4901 };

  function decideAt(pin: { latitude: number; longitude: number }, boards: UserBoard[], knownBoards: UserBoard[] = []) {
    const gym = { gymUuid: 'stranger', gymName: 'Their garage', ...pin, boards, isFullList: true };
    return decideArrival({
      session: 'none',
      link: 'none',
      activeBoard: farActive,
      activePlace: placeOfActiveBoard(farActive, []),
      evidence: {
        heard: [heardMoonBoard],
        gps: gpsEvidenceFrom({ gyms: [gym], gymless: [] }, nearPin, [farActive, ...knownBoards], visible),
        wifi: null,
      },
      visit: null,
      undone: [],
      pickedThisOpening: false,
      climbsListTouched: false,
    });
  }
  const visible = () => true;
  const theirs = (pin: { latitude: number; longitude: number }) =>
    testBoard('theirs', { gymUuid: 'stranger', gymName: 'Their garage', ...pin }, { boardType: 'moonboard' });

  it('is a card at a stranger’s home wall, whose pin is rounded', () => {
    expect(decideAt(roundedPin, [theirs(roundedPin)])).toMatchObject({ outcome: 'card' });
  });

  it('is a card when the board’s own pin is exact and out of reach', () => {
    expect(decideAt(roundedPin, [theirs({ latitude: 51.5131, longitude: -0.1 })])).toMatchObject({ outcome: 'card' });
  });

  it('is a switch at a real gym with an exact pin', () => {
    const pin = { latitude: 51.5101, longitude: -0.1002 };
    expect(decideAt(pin, [theirs(pin)])).toMatchObject({ outcome: 'switch', evidence: 'box_and_gps' });
  });

  it('is a switch when a board there says exactly where it is, in reach', () => {
    const exact = theirs({ latitude: 51.5111, longitude: -0.1002 });
    expect(decideAt(roundedPin, [exact])).toMatchObject({ outcome: 'switch' });
    // Also one of the climber's own that the gym doesn't list.
    const ownThere = testBoard('own', { ...GYM_B, gymUuid: 'stranger', latitude: 51.5111 }, { isPublic: false });
    expect(decideAt(roundedPin, [theirs(roundedPin)], [ownThere])).toMatchObject({ outcome: 'switch' });
  });
});
