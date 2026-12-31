import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../clock', () => ({ nowMs: () => Date.parse('2026-12-30T10:00:00.000Z') }));

import {
  forgetCrewRingMarks,
  forgetCrewRings,
  hadRingsLastTime,
  markCrewRingOpened,
  readCrewRingsMemory,
  rememberHadRings,
  resetCrewRingsMemoryForTests,
} from '../crew-rings-memory';

const NOTHING = { hadRings: undefined, marks: {} };
const stored = new Map<string, string>();
/** The app starts again with what is on the phone. */
const restart = () =>
  resetCrewRingsMemoryForTests({
    getString: (key: string) => stored.get(key),
    set: (key: string, value: unknown) => void stored.set(key, String(value)),
    remove: (key: string) => stored.delete(key),
  });

beforeEach(() => {
  stored.clear();
  restart();
});
afterEach(() => resetCrewRingsMemoryForTests());

describe('what this phone keeps for the crew rings', () => {
  it('is there after a restart, for the same account alone', () => {
    rememberHadRings('me', true);
    markCrewRingOpened('me', 'kim', '2026-12-22T10:00:00.000Z');
    restart();
    expect(readCrewRingsMemory('me')).toMatchObject({ hadRings: true, marks: { kim: '2026-12-22T10:00:00.000Z' } });
    expect(readCrewRingsMemory('other')).toEqual(NOTHING);
    expect(readCrewRingsMemory(undefined)).toEqual(NOTHING);
  });

  it('knows for the first frame, before the account is read, and that there was nobody too', () => {
    expect(hadRingsLastTime()).toBeUndefined();
    rememberHadRings('me', false);
    restart();
    expect(hadRingsLastTime()).toBe(false);
  });

  it('is never mixed with that of another account', () => {
    markCrewRingOpened('me', 'kim', '2026-12-22T10:00:00.000Z');
    rememberHadRings('other', true);
    expect(readCrewRingsMemory('other')).toMatchObject({ hadRings: true, marks: {} });
    expect(readCrewRingsMemory('me')).toEqual(NOTHING);
  });

  it('goes at sign-out, from the phone too', () => {
    rememberHadRings('me', true);
    forgetCrewRings();
    expect(readCrewRingsMemory('me')).toEqual(NOTHING);
    expect(stored.size).toBe(0);
  });

  it('loses only the marks when they turn the history on or off', () => {
    rememberHadRings('me', true);
    markCrewRingOpened('me', 'kim', '2026-12-22T10:00:00.000Z');
    forgetCrewRingMarks();
    expect(readCrewRingsMemory('me')).toMatchObject({ hadRings: true, marks: {} });
  });

  it('drops marks from before anything the server still lists', () => {
    markCrewRingOpened('me', 'long-ago', '2026-12-01T10:00:00.000Z');
    markCrewRingOpened('me', 'kim', '2026-12-22T10:00:00.000Z');
    expect(Object.keys(readCrewRingsMemory('me').marks)).toEqual(['kim']);
  });

  it('starts empty from something it cannot read, and works without storage', () => {
    stored.set('rings', '{"account":');
    restart();
    expect(readCrewRingsMemory('me')).toEqual(NOTHING);
    resetCrewRingsMemoryForTests(null);
    markCrewRingOpened('me', 'kim', '2026-12-22T10:00:00.000Z');
    expect(readCrewRingsMemory('me').marks.kim).toBeDefined();
  });
});
