import { describe, expect, it } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import type { ClimbChoice } from '../climb-choices';
import type { SearchedBoard } from '../searched-boards';
import { foundClimbs, projectOf, suggestedClimbs, type WhichClimbItem } from '../which-climb-list';

const FILMED = Date.UTC(2026, 11, 24, 17, 0, 0);
const HOUR = 60 * 60_000;
const sent = (uuid: string, hoursAfter: number, changes: Partial<AscentFeedItem> = {}) =>
  ({
    uuid,
    climbUuid: `climb-${uuid}`,
    boardType: 'kilter',
    angle: 40,
    isMirror: false,
    status: 'send',
    climbedAt: new Date(FILMED + hoursAfter * HOUR).toISOString(),
    ...changes,
  }) as AscentFeedItem;
const tried = (uuid: string, hoursAfter: number, changes: Partial<AscentFeedItem> = {}) =>
  sent(uuid, hoursAfter, { status: 'attempt', ...changes });
const climb = (uuid: string) => ({ uuid }) as Climb;
const board = (key: string, angle = 40) =>
  ({ key, name: key, config: { boardName: 'kilter', angle } }) as SearchedBoard;
/** What the clock points at. With a log it is that log, and otherwise it was only lit. */
const offer = (kind: ClimbChoice['kind'], log: AscentFeedItem, isLit = false): ClimbChoice => ({
  kind,
  project: {
    boardName: log.boardType,
    layoutId: 1,
    climbUuid: log.climbUuid,
    climbName: `The ${log.uuid}`,
    angle: log.angle,
    isMirror: log.isMirror,
    tickUuid: isLit ? null : log.uuid,
    sessionId: null,
  },
  wallAt: isLit ? FILMED : null,
  tickAt: isLit ? null : FILMED,
  needsAngle: false,
});
/** An offer by the climb it is of, and any other row by its key. */
const keysOf = (items: readonly WhichClimbItem[]) =>
  items.map((item) => (item.kind === 'offer' ? `offer:${projectOf(item).climbUuid}` : item.key));

describe('suggestedClimbs', () => {
  it('puts what the clock points at on top, each under what it is, and nothing twice', () => {
    const [suggested, near, later, mine] = [sent('one', 1), sent('two', 2), sent('three', 3), sent('four', 4)];
    const items = suggestedClimbs(
      [
        offer('suggested', suggested),
        offer('nearby', near),
        offer('nearby', sent('lit', 0), true),
        offer('next', later),
        offer('previous', sent('before', -1)),
        offer('session', mine),
        offer('recent', sent('today', 0), true),
      ],
      [mine, later, near, suggested, sent('old', -30)],
    );
    expect(keysOf(items)).toEqual([
      'offer:climb-one',
      'closest',
      'offer:climb-two',
      'offer:climb-lit',
      'next',
      'offer:climb-three',
      'previous',
      'offer:climb-before',
      'session',
      'offer:climb-four',
      'recent',
      'offer:climb-today',
      'logbook',
      'log:old',
    ]);
    expect(items.at(-2)).toMatchObject({ title: { of: 'logbook', isRest: true } });
    expect(new Set(items.map(({ key }) => key)).size).toBe(items.length);
  });

  it('gives an offer all of its log when that is here, so it needs no lookup', () => {
    const log = sent('one', 1);
    expect(suggestedClimbs([offer('suggested', log)], [log])[0]).toMatchObject({ kind: 'offer', log });
    expect(suggestedClimbs([offer('suggested', log)], [])[0]).toMatchObject({ kind: 'offer', log: undefined });
  });

  it('claims no match without one', () => {
    const items = suggestedClimbs([], [sent('newest', 0), sent('older', -3)]);
    expect(keysOf(items)).toEqual(['logbook', 'log:newest', 'log:older']);
    expect(items[0]).toMatchObject({ title: { of: 'logbook', isRest: false } });
  });

  it('shows a climb once, however often they sent it, but another angle or the other way round for itself', () => {
    const on = { climbUuid: 'same' };
    const sends = [
      sent('last', 0, on),
      sent('earlier', -48, on),
      sent('steeper', -50, { ...on, angle: 45 }),
      sent('mirrored', -51, { ...on, isMirror: true }),
    ];
    expect(keysOf(suggestedClimbs([], sends))).toEqual(['logbook', 'log:last', 'log:steeper', 'log:mirrored']);
  });

  it('has the climbs they only tried between the ones they sent', () => {
    const items = suggestedClimbs([], [sent('top', 0), tried('project', -1), sent('warm-up', -2)]);
    expect(keysOf(items)).toEqual(['logbook', 'log:top', 'log:project', 'log:warm-up']);
  });

  it('has the last log of a climb, and not the tries before it', () => {
    const on = { climbUuid: 'same' };
    const logs = [sent('top', 0, on), tried('second', -0.2, on), tried('first', -0.4, on)];
    expect(keysOf(suggestedClimbs([], logs))).toEqual(['logbook', 'log:top']);
    expect(keysOf(suggestedClimbs([], logs.slice(1)))).toEqual(['logbook', 'log:second']);
  });

  it('does not call a climb a project that they sent the same day, and leaves its row where it was', () => {
    const on = { climbUuid: 'same' };
    const logs = [tried('lap', 0, on), sent('other', -0.5), tried('again', -1, on), sent('top', -2, on)];
    expect(keysOf(suggestedClimbs([], logs.slice(0, 3)))).toEqual(['logbook', 'log:lap', 'log:other']);
    expect(keysOf(suggestedClimbs([], logs))).toEqual(['logbook', 'log:top', 'log:other']);
  });

  it('goes by the last try when they sent it on another day', () => {
    const on = { climbUuid: 'same' };
    const logs = [tried('today', 0, on), sent('last-week', -170, on)];
    expect(keysOf(suggestedClimbs([], logs))).toEqual(['logbook', 'log:today']);
  });

  it('has nothing more of the climb on top, tried or sent', () => {
    const on = { climbUuid: 'same' };
    const match = sent('top', 1, on);
    const items = suggestedClimbs(
      [offer('nearby', match)],
      [tried('lap', 2, on), match, tried('project', -1), tried('first', -2, on)],
    );
    expect(keysOf(items)).toEqual(['closest', 'offer:same', 'logbook', 'log:project']);
  });

  it('is empty when they logged nothing', () => {
    expect(suggestedClimbs([], [])).toEqual([]);
  });
});

describe('foundClimbs', () => {
  const results = (key: string, uuids: string[], hasMore = false) => ({
    board: board(key),
    climbs: uuids.map(climb),
    hasMore,
    isLoadingMore: false,
  });
  const logged = (logs: AscentFeedItem[], hasMore = false) => ({ logs, hasMore, isLoadingMore: false });

  it('has what they logged first, and then what each board has left', () => {
    const items = foundClimbs('the', [], logged([sent('mine', 0, { climbUuid: 'a' })]), [
      results('Garage', ['a', 'b'], true),
      results('Gym', []),
      results('Cave', ['c']),
    ]);
    expect(keysOf(items)).toEqual([
      'logbook',
      'log:mine',
      'board:Garage',
      'climb:Garage:b',
      'more:Garage',
      'board:Cave',
      'climb:Cave:c',
    ]);
  });

  it('has a climb that they only tried once, under their own', () => {
    const on = { climbUuid: 'a' };
    const items = foundClimbs('the', [], logged([tried('second', 0, on), tried('first', -1, on)]), [
      results('Garage', ['a', 'b']),
    ]);
    expect(keysOf(items)).toEqual(['logbook', 'log:second', 'board:Garage', 'climb:Garage:b']);
  });

  it('keeps a climb on its board when they only logged it at another angle', () => {
    const items = foundClimbs('the', [], logged([sent('mine', 0, { climbUuid: 'a', angle: 25 })]), [
      results('Garage', ['a']),
    ]);
    expect(keysOf(items)).toContain('climb:Garage:a');
  });

  it('has a climb once that comes back on the next page', () => {
    const items = foundClimbs('the', [], logged([]), [results('Garage', ['a', 'b', 'b', 'c'])]);
    expect(keysOf(items)).toEqual(['board:Garage', 'climb:Garage:a', 'climb:Garage:b', 'climb:Garage:c']);
  });

  it('still offers more of a board whose first page they have logged already', () => {
    const items = foundClimbs('the', [], logged([sent('mine', 0, { climbUuid: 'a' })]), [
      results('Garage', ['a'], true),
    ]);
    expect(keysOf(items)).toEqual(['logbook', 'log:mine', 'board:Garage', 'more:Garage']);
  });

  it('offers more of their own logs under those, before the boards', () => {
    const items = foundClimbs('the', [], logged([sent('mine', 0)], true), [results('Garage', ['b'], true)]);
    expect(keysOf(items)).toEqual([
      'logbook',
      'log:mine',
      'more:logbook',
      'board:Garage',
      'climb:Garage:b',
      'more:Garage',
    ]);
    expect(items[2]).toMatchObject({ kind: 'more', board: null });
  });

  it('has the likeliest climbs of that name first, and none of the others', () => {
    const [match, other] = [sent('Match', 0), sent('other', 1)];
    const items = foundClimbs(
      'match',
      [offer('nearby', match), offer('nearby', other)],
      logged([match, sent('rematch', -3)]),
      [results('Garage', ['climb-Match', 'b'])],
    );
    expect(keysOf(items)).toEqual([
      'closest',
      'offer:climb-Match',
      'logbook',
      'log:rematch',
      'board:Garage',
      'climb:Garage:b',
    ]);
  });
});

describe('projectOf', () => {
  it('is the log of a row, at the angle and the way round that it was climbed', () => {
    const log = sent('one', 0, { angle: 25, isMirror: true, layoutId: null });
    const [, item] = suggestedClimbs([], [log]);
    expect(item.kind === 'log' && projectOf(item)).toMatchObject({
      climbUuid: 'climb-one',
      layoutId: null,
      angle: 25,
      isMirror: true,
      tickUuid: 'one',
    });
  });

  it('is at the angle of the board for a climb they searched for, or its own where each climb has one', () => {
    const at = (boardName: string, angle: number) =>
      projectOf({
        kind: 'climb',
        key: 'one',
        climb: { uuid: 'one', name: 'One', statsAngle: 30 } as Climb,
        board: { key: 'b', name: 'b', config: { boardName, angle } } as SearchedBoard,
      }).angle;
    expect([at('kilter', 45), at('woods', 45)]).toEqual([45, 30]);
  });
});
