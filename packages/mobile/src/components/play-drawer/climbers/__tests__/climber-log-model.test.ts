import { describe, expect, it } from 'vitest';
import {
  buildEveryoneItems,
  countOtherClimbers,
  indexSharedSends,
  isAnonymousLog,
  planClimbersCard,
  toClimberEntry,
  type ClimberLog,
  type EntryContext,
  type EveryoneListItem,
} from '../climber-log-model';
import { serverLog } from './helpers/climb-logs-server';

const noted = (userId: string, overrides: Partial<ClimberLog> = {}) =>
  serverLog(userId, { comment: `${userId} says`, ...overrides });
const context = (overrides: Partial<EntryContext> = {}): EntryContext => ({
  boardName: 'kilter',
  followedUserIds: new Set(),
  sharedSendsByUser: new Map(),
  ...overrides,
});
const plan = (overrides: Partial<Parameters<typeof planClimbersCard>[0]> = {}) =>
  planClimbersCard({
    everyone: [],
    withNotes: [],
    likeMe: [],
    viewerId: 'me',
    viewerHasLogged: true,
    context: context(),
    ...overrides,
  });
const names = (entries: ReadonlyArray<{ log: ClimberLog }>) => entries.map(({ log }) => log.userId);

describe('planClimbersCard', () => {
  it('takes the newest notes whoever wrote them, and marks the ones the viewer follows', () => {
    const card = plan({
      withNotes: [noted('stranger'), noted('friend'), noted('other')],
      context: context({ followedUserIds: new Set(['friend']) }),
    });
    expect(names(card.notes)).toEqual(['stranger', 'friend']);
    expect(card.notes.map(({ following }) => following)).toEqual([false, true]);
  });

  it('shows a third note to a climber who has not logged the climb', () => {
    const withNotes = [noted('a'), noted('b'), noted('c'), noted('d')];
    expect(plan({ withNotes }).notes).toHaveLength(2);
    expect(plan({ withNotes, viewerHasLogged: false }).notes).toHaveLength(3);
  });

  it('lists nobody twice, and never the viewer', () => {
    const card = plan({
      everyone: [serverLog('me'), noted('a'), serverLog('b')],
      withNotes: [noted('me'), noted('a')],
      likeMe: [
        noted('a', { sharedSends: 9 }),
        serverLog('b', { sharedSends: 4 }),
        serverLog('me', { sharedSends: 99 }),
      ],
    });
    expect(names(card.notes)).toEqual(['a']);
    expect(names(card.likeYou)).toEqual(['b']);
    expect(card.quiet).toEqual([]);
  });

  it('on a climb with no notes, shows the newest few logs instead, and still nobody twice', () => {
    const everyone = ['a', 'b', 'c', 'd', 'e'].map((userId) => serverLog(userId));
    const card = plan({
      everyone,
      likeMe: [serverLog('a', { sharedSends: 5 }), serverLog('e', { sharedSends: 3 })],
    });
    expect(names(card.quiet)).toEqual(['a', 'b', 'c', 'd']);
    expect(names(card.likeYou)).toEqual(['e']);
  });

  it('does not call a note of spaces a note', () => {
    const card = plan({
      everyone: [serverLog('a', { comment: '  \n' })],
      withNotes: [serverLog('a', { comment: ' ' })],
    });
    expect(card.notes).toEqual([]);
    expect(names(card.quiet)).toEqual(['a']);
  });
});

describe('toClimberEntry', () => {
  it('knows how many climbs both have sent from the ranked answer when the row does not say', () => {
    const sharedSendsByUser = indexSharedSends([
      serverLog('a', { sharedSends: 12 }),
      serverLog('b', { sharedSends: 0 }),
    ]);
    expect(toClimberEntry(serverLog('a'), context({ sharedSendsByUser })).sharedSends).toBe(12);
    expect(toClimberEntry(serverLog('b'), context({ sharedSendsByUser })).sharedSends).toBeNull();
  });

  it('is the same entry while the log and what is known about its climber stay the same', () => {
    const log = serverLog('a');
    const entry = toClimberEntry(log, context());
    expect(toClimberEntry(log, context({ sharedSendsByUser: new Map([['b', 3]]) }))).toBe(entry);

    const followed = toClimberEntry(log, context({ followedUserIds: new Set(['a']) }));
    expect(followed).not.toBe(entry);
    expect(followed.following).toBe(true);
    expect(toClimberEntry(log, context({ sharedSendsByUser: new Map([['a', 3]]) })).sharedSends).toBe(3);
    expect(toClimberEntry({ ...log, upvotes: 1 }, context()).log.upvotes).toBe(1);
  });

  it('offers likes and replies only when the server serves them', () => {
    const { upvotes: _upvotes, ...older } = serverLog('a');
    expect(toClimberEntry(serverLog('a'), context()).social).toBe(true);
    expect(toClimberEntry(older, context()).social).toBe(false);
  });

  it('gives an anonymous spray-wall climber no thread, no follow mark and no shared sends', () => {
    const spray = context({
      boardName: 'spray',
      followedUserIds: new Set(['made-up']),
      sharedSendsByUser: new Map([['made-up', 3]]),
    });
    const entry = toClimberEntry(serverLog('made-up', { userDisplayName: null }), spray);
    expect(entry).toMatchObject({ anonymous: true, social: false, following: false, sharedSends: null });
    expect(toClimberEntry(serverLog('named'), spray)).toMatchObject({ anonymous: false, social: true });
  });

  it('treats a missing name as anonymous on a spray wall only', () => {
    const nameless = serverLog('a', { userDisplayName: null });
    expect(isAnonymousLog(nameless, 'spray')).toBe(true);
    expect(isAnonymousLog(nameless, 'kilter')).toBe(false);
  });
});

describe('countOtherClimbers', () => {
  const page = (climberCount: number | null | undefined, ...items: ClimberLog[]) => ({
    items,
    cursor: null,
    hasMore: false,
    climberCount,
  });

  it("takes the viewer's own log off the server's count", () => {
    expect(countOtherClimbers(page(16, serverLog('me'), serverLog('a')), 'me')).toBe(15);
    expect(countOtherClimbers(page(16, serverLog('a')), 'me')).toBe(16);
    expect(countOtherClimbers(page(16, serverLog('me')), undefined)).toBe(16);
  });

  it('is no number at all when the server gave none, never the rows loaded so far', () => {
    expect(countOtherClimbers(page(null, serverLog('a')), 'me')).toBeNull();
    expect(countOtherClimbers(page(undefined, serverLog('a')), 'me')).toBeNull();
    expect(countOtherClimbers(undefined, 'me')).toBeNull();
  });
});

describe('buildEveryoneItems', () => {
  const build = (overrides: Partial<Parameters<typeof buildEveryoneItems>[0]> = {}) =>
    buildEveryoneItems({ noted: [], others: [], viewerId: 'me', columns: 2, context: context(), ...overrides });
  const shape = (items: EveryoneListItem[]) =>
    items.map((item) => {
      switch (item.kind) {
        case 'heading':
          return item.section;
        case 'note':
          return item.entry.log.userId;
        default:
          return names(item.entries);
      }
    });

  it('puts climbers with a note first, then everyone else two to a line', () => {
    const items = build({
      noted: [noted('a'), noted('b')],
      others: [serverLog('c'), noted('a'), serverLog('d'), serverLog('me'), serverLog('e')],
    });
    expect(shape(items)).toEqual(['notes', 'a', 'b', 'everyoneElse', ['c', 'd'], ['e']]);
  });

  it('gives a log with a video a row of its own, and leaves no hole in the line around it', () => {
    const items = build({
      others: ['c', 'd', 'e', 'f'].map((climber) => serverLog(climber)),
      hasVideo: ({ userId }) => userId === 'd',
    });
    expect(shape(items)).toEqual(['everyoneElse', 'd', ['c', 'e'], ['f']]);
  });

  it('gives each climber a line of their own at large text', () => {
    const items = build({ others: [serverLog('c'), serverLog('d')], columns: 1 });
    expect(shape(items)).toEqual(['everyoneElse', ['c'], ['d']]);
  });

  it('has no heading over nothing, and a key per item', () => {
    expect(build({ noted: [noted('me')], others: [serverLog('me')] })).toEqual([]);
    const keys = build({ noted: [noted('a')], others: [serverLog('b'), serverLog('c'), serverLog('d')] }).map(
      ({ key }) => key,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });
});
