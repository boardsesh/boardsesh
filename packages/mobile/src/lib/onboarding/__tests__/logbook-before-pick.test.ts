import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import {
  boardPickHref,
  decideFirstRunEntry,
  hrefAfterFramingCard,
  importHref,
  isReplayWalkthrough,
  logbookBeforePickModeFor,
  parseLogbookBeforePickMode,
  rankBoardsForRow,
  rowForBoardParam,
} from '../logbook-before-pick';

const OFFER = { audience: 'NEW_ACCOUNT', boardType: null };
const READY = { enabled: true, signedIn: true, offline: false, offer: OFFER };

function board(uuid: string, boardType: string): UserBoard {
  return { uuid, boardType } as unknown as UserBoard;
}

describe('decideFirstRunEntry', () => {
  it('opens the logbook step with the flag on, signed in, online and an offer', () => {
    expect(decideFirstRunEntry(READY)).toBe('logbook');
  });

  // Each of these goes straight to the picker: the pick is never blocked.
  it.each([
    ['the flag is off', { enabled: false }],
    ['signed out', { signedIn: false }],
    ['offline', { offline: true }],
    ['no offer, a failed read or a timeout', { offer: null }],
  ])('opens the picker when %s', (_label, change) => {
    expect(decideFirstRunEntry({ ...READY, ...change })).toBe('picker');
  });
});

describe('the logbook step mode', () => {
  it('reads the first run and the replay, and nothing else', () => {
    expect(logbookBeforePickModeFor({ source: 'first-board' })).toBe('first-run');
    expect(logbookBeforePickModeFor({ replay: '1' })).toBe('replay');
    expect(logbookBeforePickModeFor({ replay: '1', source: 'first-board' })).toBe('replay');
    // The launch gate's branded page.
    expect(logbookBeforePickModeFor({})).toBeNull();
    expect(logbookBeforePickModeFor({ source: 'onboarding' })).toBeNull();
  });

  it('reads the import route param back', () => {
    expect(parseLogbookBeforePickMode('first-run')).toBe('first-run');
    expect(parseLogbookBeforePickMode('replay')).toBe('replay');
    expect(parseLogbookBeforePickMode(undefined)).toBeNull();
    expect(parseLogbookBeforePickMode('1')).toBeNull();
  });

  it('marks a replay only with replay=1', () => {
    expect(isReplayWalkthrough({ replay: '1' })).toBe(true);
    expect(isReplayWalkthrough({ replay: 'true' })).toBe(false);
    expect(isReplayWalkthrough({})).toBe(false);
  });
});

describe('hrefAfterFramingCard', () => {
  it('asks about the logbook first on a replay with the flag on', () => {
    expect(hrefAfterFramingCard({ replay: true, logbookEnabled: true })).toEqual({
      pathname: '/onboarding',
      params: { step: 'logbook', replay: '1' },
    });
  });

  it('goes to the board step as today otherwise', () => {
    const boardStep = { pathname: '/onboarding', params: { step: 'board' } };
    expect(hrefAfterFramingCard({ replay: true, logbookEnabled: false })).toEqual(boardStep);
    expect(hrefAfterFramingCard({ replay: false, logbookEnabled: true })).toEqual(boardStep);
  });
});

describe('the way on to the pick', () => {
  it('continues a first run to the first-board picker', () => {
    expect(boardPickHref('first-run', 'kilter')).toEqual({
      pathname: '/boards',
      params: { source: 'onboarding', firstBoard: '1' },
    });
  });

  it('continues a replay to the board step, with the chosen brand when there is one', () => {
    expect(boardPickHref('replay', 'tension')).toEqual({
      pathname: '/onboarding',
      params: { step: 'board', brand: 'tension' },
    });
    expect(boardPickHref('replay', null)).toEqual({ pathname: '/onboarding', params: { step: 'board' } });
  });

  it('opens the brand import marked as onboarding, counted as the offer only on a first run', () => {
    expect(importHref('first-run', 'moonboard')).toEqual({
      pathname: '/import-logbook',
      params: { board: 'moonboard', onboarding: 'first-run', entry: 'offer' },
    });
    expect(importHref('replay', 'moonboard')).toEqual({
      pathname: '/import-logbook',
      params: { board: 'moonboard', onboarding: 'replay' },
    });
  });

  it('maps a board param back to its row', () => {
    expect(rowForBoardParam('kilter')).toBe('kilter');
    expect(rowForBoardParam('soill')).toBe('other');
    expect(rowForBoardParam('other')).toBe('other');
    expect(rowForBoardParam('spray')).toBeNull();
    expect(rowForBoardParam(undefined)).toBeNull();
  });
});

describe('rankBoardsForRow', () => {
  const boards = [board('a', 'kilter'), board('b', 'tension'), board('c', 'decoy'), board('d', 'tension')];

  it('puts the chosen brand first and keeps each group in order', () => {
    expect(rankBoardsForRow(boards, 'tension').map((entry) => entry.uuid)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('treats the smaller Aurora brands as the "other" row', () => {
    expect(rankBoardsForRow(boards, 'other').map((entry) => entry.uuid)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('leaves the order alone with no brand', () => {
    expect(rankBoardsForRow(boards, null).map((entry) => entry.uuid)).toEqual(['a', 'b', 'c', 'd']);
  });
});
