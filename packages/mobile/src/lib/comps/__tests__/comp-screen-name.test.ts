import { describe, expect, it } from 'vitest';
import {
  SCREEN_NAME_MAX_LENGTH,
  screenNameCounter,
  screenNameLength,
  screenNameProblem,
  suggestedScreenName,
} from '../comp-screen-name';

describe('screen name limit', () => {
  it('is the 16 characters the database allows', () => {
    expect(SCREEN_NAME_MAX_LENGTH).toBe(16);
  });

  it.each([
    ['', 0, 'empty'],
    ['   ', 0, 'empty'],
    ['Sam', 3, null],
    ['  Sam  ', 3, null],
    ['Sixteen chars ok', 16, null],
    ['Seventeen chars!!', 17, 'too_long'],
    ['🧗‍♀️', 4, null],
    ['Zoë', 3, null],
  ] as const)('%j is %d characters (%s)', (name, length, problem) => {
    expect(screenNameLength(name)).toBe(length);
    expect(screenNameProblem(name)).toBe(problem);
  });

  it.each([
    [undefined, ''],
    [null, ''],
    ['  Mia Jansen  ', 'Mia Jansen'],
    ['Alexandria Okafor', 'Alexandria Okafo'],
    ['Fifteen chars a 🧗‍♀️', 'Fifteen chars a'],
  ] as const)('suggests %j as %j so the join sheet opens ready to join', (displayName, suggested) => {
    expect(suggestedScreenName(displayName)).toBe(suggested);
    expect(screenNameProblem(suggested)).toBe(suggested === '' ? 'empty' : null);
  });

  it('counts up to the limit for the field', () => {
    expect(screenNameCounter('Mia Jansen')).toEqual({ used: 10, max: 16, over: false });
    expect(screenNameCounter('Alexandria Okafor')).toEqual({ used: 17, max: 16, over: true });
  });
});
