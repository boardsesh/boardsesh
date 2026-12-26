import { describe, expect, it } from 'vitest';
import {
  CLIMB_LATER_INTRO_ACCOUNTS_BEFORE,
  climbLaterIntroContent,
  decideClimbLaterIntroTurn,
  isClimbLaterIntroAccount,
  isQuietTab,
  type ClimbLaterIntroTurnInput,
} from '../climb-later-intro-rule';

describe('who is told', () => {
  const CUT_OFF = Date.parse(CLIMB_LATER_INTRO_ACCOUNTS_BEFORE);

  it.each([
    ['an account made the moment before', new Date(CUT_OFF - 1).toISOString(), true],
    ['an account made on the dot', new Date(CUT_OFF).toISOString(), false],
    ['an old account', '2025-03-01T08:00:00.000Z', true],
    ['an account whose date is not known yet', undefined, undefined],
    ['an account with a date nobody can read', 'soon', undefined],
  ])('%s: %s', (_who, createdAt, told) => {
    expect(isClimbLaterIntroAccount(createdAt)).toBe(told);
  });

  it('goes by a date in UTC, whatever the phone is set to', () => {
    expect(new Date(CUT_OFF).toISOString()).toBe(CLIMB_LATER_INTRO_ACCOUNTS_BEFORE);
  });
});

describe('when it takes its turn', () => {
  const QUIET: ClimbLaterIntroTurnInput = {
    ready: true,
    openedForSomething: false,
    otherPromptShown: false,
    logbookOffer: 'none',
    offline: false,
    quiet: true,
    listStatus: 'ready',
    countSettled: true,
    climbs: 23,
    waitedForList: false,
  };
  const turn = (changes: Partial<ClimbLaterIntroTurnInput> = {}) => decideClimbLaterIntroTurn({ ...QUIET, ...changes });

  it('shows on a quiet tab', () => {
    expect(turn()).toBe('show');
    expect(turn({ logbookOffer: 'off' })).toBe('show');
  });

  it.each<[string, Partial<ClimbLaterIntroTurnInput>]>([
    ['the launch is not over', { ready: false }],
    ['the launch link is still being read', { openedForSomething: undefined }],
    ['"bring your logbook" has not decided', { logbookOffer: 'pending' }],
    ['something is up', { quiet: false }],
    ['the list is loading', { listStatus: 'loading' }],
    ['the number can still change', { countSettled: false }],
  ])('waits while %s', (_why, changes) => {
    expect(turn(changes)).toBe('wait');
  });

  it.each<[string, Partial<ClimbLaterIntroTurnInput>]>([
    ['another prompt or a link came up', { otherPromptShown: true }],
    ['"bring your logbook" came up', { logbookOffer: 'shown' }],
    ['a link or a notification opened the app', { openedForSomething: true }],
    ['the server has no Climb later', { listStatus: 'unsupported' }],
  ])('leaves the launch alone when %s', (_why, changes) => {
    expect(turn(changes)).toBe('none');
    expect(turn({ ...changes, ready: false })).toBe('none');
  });

  it('does not wait for an offer that needs a signal when there is none', () => {
    expect(turn({ logbookOffer: 'pending', offline: true })).toBe('show');
  });

  it('gives up on the number after a while, and not on the sheet', () => {
    expect(turn({ listStatus: 'loading', waitedForList: true })).toBe('show');
    expect(turn({ countSettled: false, waitedForList: true })).toBe('show');
  });

  it('gives up on a list that is empty and may only not have been pulled yet', () => {
    const empty = { climbs: 0, countSettled: false };
    expect(turn(empty)).toBe('wait');
    expect(turn({ ...empty, waitedForList: true })).toBe('give-up');
    expect(turn({ ...empty, waitedForList: true, otherPromptShown: true })).toBe('none');
    expect(turn({ climbs: 0 })).toBe('show');
    // Nothing answered at all: that says nothing of an empty list.
    expect(turn({ ...empty, listStatus: 'loading', waitedForList: true })).toBe('show');
  });
});

describe('what it can say', () => {
  it('gives a number only when the list has loaded, holds something and will not change', () => {
    expect(climbLaterIntroContent('ready', 23, true)).toEqual({ kind: 'counted', climbs: 23 });
    expect(climbLaterIntroContent('ready', 23, false)).toEqual({ kind: 'unknown' });
    expect(climbLaterIntroContent('ready', 0, true)).toEqual({ kind: 'none' });
    expect(climbLaterIntroContent('ready', 0, false)).toEqual({ kind: 'unknown' });
    expect(climbLaterIntroContent('loading', 0, true)).toEqual({ kind: 'unknown' });
  });
});

describe('isQuietTab', () => {
  it.each([
    [['(tabs)', 'home'], true],
    [['(tabs)', 'climbs'], true],
    [['(tabs)', 'record'], false],
    [['(tabs)', 'discover', 'smart', '[type]'], false],
    [['play'], false],
    [['video'], false],
    [['wall-display'], false],
    [[], false],
  ])('%j: %s', (segments, quiet) => {
    expect(isQuietTab(segments)).toBe(quiet);
  });
});
