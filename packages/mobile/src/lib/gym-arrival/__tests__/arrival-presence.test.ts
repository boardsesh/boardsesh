import { describe, expect, it, vi } from 'vitest';

vi.mock('../../graphql/client', () => ({ getHttpClient: vi.fn() }));

import { placeOfBoard } from '../arrival-place';
import { gymBySerial, presenceAt } from '../arrival-presence';
import { GYM_A, GYM_B, heardBoard, heardMoonBoard, NO_GYM, testBoard } from './arrival-test-boards';

const atA = testBoard('a1', GYM_A);
const atB = testBoard('b1', GYM_B);
const inB = { latitude: GYM_B.latitude, longitude: GYM_B.longitude };
const inA = { latitude: GYM_A.latitude, longitude: GYM_A.longitude };
const placeB = placeOfBoard(atB);

describe('gymBySerial', () => {
  it('takes a serial at a gym, with nothing named elsewhere', () => {
    expect(gymBySerial([heardBoard(atB), heardMoonBoard], null)).toBe('gym-b');
    expect(gymBySerial([heardBoard(atB)], inB)).toBe('gym-b');
  });

  it.each([
    ['a box known by its Bluetooth id only', [heardBoard(atB, 'device_id')], null],
    ['another gym’s board beside it', [heardBoard(atB), heardBoard(atA)], null],
    ['another gym’s board beside it, known by its box', [heardBoard(atB), heardBoard(atA, 'device_id')], null],
    ['a wall at no gym', [heardBoard(testBoard('home', NO_GYM))], null],
    ['a private board’s stub', [heardBoard(testBoard('', GYM_B))], null],
    ['a position somewhere else', [heardBoard(atB)], inA],
    ['nothing', [], inB],
  ])('takes no %s', (_name, rows, position) => {
    expect(gymBySerial(rows, position)).toBeNull();
  });
});

describe('presenceAt', () => {
  const unknown = { serialGymUuid: null, gps: null, position: null };
  const gpsAt = (distanceMeters: number, isSurelyHere: boolean) => ({
    accuracyMeters: 20,
    ageMs: 0,
    gyms: [{ ...GYM_B, boards: [atB], distanceMeters, isFullList: false, isSurelyHere }],
    otherBoards: [],
    possibleBoards: [],
  });

  it('is here by a serial or by a position at an exact pin', () => {
    expect(presenceAt(placeB, { ...unknown, serialGymUuid: 'gym-b' })).toBe('here');
    expect(presenceAt(placeB, { ...unknown, position: inB })).toBe('here');
    const hidden = { ...placeB, latitude: null, longitude: null };
    expect(presenceAt(hidden, { ...unknown, position: inB, gps: gpsAt(40, true) })).toBe('here');
  });

  it('is unknown without either, and by a rounded pin', () => {
    expect(presenceAt(placeB, unknown)).toBe('unknown');
    expect(presenceAt(placeB, { ...unknown, serialGymUuid: 'gym-a' })).toBe('unknown');
    const rounded = { ...placeB, latitude: 51.51, longitude: -0.1 };
    const position = { latitude: 51.51, longitude: -0.1 };
    expect(presenceAt(rounded, { ...unknown, position, gps: gpsAt(40, false) })).toBe('unknown');
    expect(presenceAt(placeOfBoard(testBoard('home', NO_GYM)), { ...unknown, position })).toBe('unknown');
  });

  it('is elsewhere by a position, whatever was heard', () => {
    expect(presenceAt(placeB, { ...unknown, serialGymUuid: 'gym-b', position: inA })).toBe('elsewhere');
  });
});
