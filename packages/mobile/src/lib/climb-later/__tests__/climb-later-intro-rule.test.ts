import { describe, expect, it } from 'vitest';
import type { ClimbLaterIntroInstall } from '../climb-later-intro-install';
import {
  climbLaterIntroContent,
  decideClimbLaterIntroTurn,
  isClimbLaterIntroOwed,
  isQuietTab,
  type ClimbLaterIntroTurnInput,
} from '../climb-later-intro-rule';

const UPDATED_AT = Date.parse('2027-01-10T10:00:00Z');
const OLD_ACCOUNT = '2025-03-01T08:00:00Z';
const NEW_ACCOUNT = '2027-01-10T10:05:00Z';

const install = (changes: Partial<ClimbLaterIntroInstall> = {}): ClimbLaterIntroInstall => ({
  hadApp: true,
  at: UPDATED_AT,
  userId: 'ana',
  seenBy: [],
  ...changes,
});

describe('who is owed the introduction', () => {
  it('is nobody on a new install, however old the account', () => {
    expect(isClimbLaterIntroOwed(install({ hadApp: false, userId: null }), 'ana', OLD_ACCOUNT)).toBe(false);
  });

  it('is the account that was signed in, without asking its age', () => {
    expect(isClimbLaterIntroOwed(install(), 'ana', undefined)).toBe(true);
  });

  it('is nobody twice, also after signing out and in', () => {
    expect(isClimbLaterIntroOwed(install({ seenBy: ['ana'] }), 'ana', OLD_ACCOUNT)).toBe(false);
  });

  it.each([
    ['an older account that signs in later', OLD_ACCOUNT, true],
    ['an account made since', NEW_ACCOUNT, false],
    ['an account whose age is not known yet', undefined, undefined],
    ['an account with an unreadable date', 'soon', false],
  ])('for %s: %s', (_who, createdAt, owed) => {
    expect(isClimbLaterIntroOwed(install({ userId: null }), 'ben', createdAt)).toBe(owed);
    // A second climber on a phone whose first one has seen it.
    expect(isClimbLaterIntroOwed(install({ seenBy: ['ana'] }), 'ben', createdAt)).toBe(owed);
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
  ])('waits while %s', (_why, changes) => {
    expect(turn(changes)).toBe('wait');
  });

  it.each<[string, Partial<ClimbLaterIntroTurnInput>]>([
    ['another prompt came up', { otherPromptShown: true }],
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
  });
});

describe('what it can say', () => {
  it('gives a number only when the list has loaded and holds something', () => {
    expect(climbLaterIntroContent('ready', 23)).toEqual({ kind: 'counted', climbs: 23 });
    expect(climbLaterIntroContent('ready', 0)).toEqual({ kind: 'none' });
    expect(climbLaterIntroContent('loading', 0)).toEqual({ kind: 'unknown' });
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
