import { describe, expect, it } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import type { SearchedBoard } from '../searched-boards';
import { closestLog, foundClimbs, suggestedClimbs, type WhichClimbItem } from '../which-climb-list';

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
const keysOf = (items: readonly WhichClimbItem[]) => items.map(({ key }) => key);

describe('closestLog', () => {
  it('is the one logged nearest in time, before or after', () => {
    const [before, after] = [sent('before', -2), sent('after', 1)];
    expect(closestLog([before, after], FILMED)).toBe(after);
    expect(closestLog([before, sent('late', 3)], FILMED)).toBe(before);
  });

  it('is a try when they never sent it', () => {
    const project = tried('project', 0.5);
    expect(closestLog([sent('other', 2), project], FILMED)).toBe(project);
  });

  it('is the send of a climb that they tried and sent around then, whichever was closer', () => {
    const on = { climbUuid: 'same' };
    const [warmUp, first, top] = [sent('warm-up', -0.5), tried('first', 0.1, on), sent('top', 0.7, on)];
    expect(closestLog([first, top, warmUp], FILMED)).toBe(top);
    const [lap, before] = [tried('lap', 0.2, on), sent('before', -1, on)];
    expect(closestLog([lap, before, warmUp], FILMED)).toBe(before);
  });

  it('is still the try when they sent it at another angle, or on another day', () => {
    const on = { climbUuid: 'same' };
    const project = tried('project', 0.5, on);
    const sends = [sent('flatter', 0.6, { ...on, angle: 20 }), sent('last-week', -170, on)];
    expect(closestLog([project, ...sends], FILMED)).toBe(project);
  });

  it('reads a time without a zone as UTC, as the server means it', () => {
    const inUtc = sent('utc', 0, { climbedAt: '2026-12-24 17:20:00' });
    expect(closestLog([sent('later', 1), inUtc], FILMED)).toBe(inUtc);
  });

  it('is nobody when the nearest is from another day', () => {
    expect(closestLog([sent('yesterday', -13), sent('tomorrow', 12.5)], FILMED)).toBeNull();
    expect(closestLog([], FILMED)).toBeNull();
  });
});

describe('suggestedClimbs', () => {
  it('puts the match on top, and only once', () => {
    const match = sent('one', 1);
    const items = suggestedClimbs(match, [sent('two', 5), match, sent('three', -30)]);
    expect(keysOf(items)).toEqual(['closest', 'log:one', 'logbook', 'log:two', 'log:three']);
    expect(items[2]).toMatchObject({ title: { of: 'logbook', hasClosest: true } });
  });

  it('claims no match without one', () => {
    const items = suggestedClimbs(null, [sent('newest', 0), sent('older', -3)]);
    expect(keysOf(items)).toEqual(['logbook', 'log:newest', 'log:older']);
    expect(items[0]).toMatchObject({ title: { of: 'logbook', hasClosest: false } });
  });

  it('shows a climb once, however often they sent it, but another angle or the other way round for itself', () => {
    const on = { climbUuid: 'same' };
    const sends = [
      sent('last', 0, on),
      sent('earlier', -48, on),
      sent('steeper', -50, { ...on, angle: 45 }),
      sent('mirrored', -51, { ...on, isMirror: true }),
    ];
    expect(keysOf(suggestedClimbs(null, sends))).toEqual(['logbook', 'log:last', 'log:steeper', 'log:mirrored']);
  });

  it('has the climbs they only tried between the ones they sent', () => {
    const items = suggestedClimbs(null, [sent('top', 0), tried('project', -1), sent('warm-up', -2)]);
    expect(keysOf(items)).toEqual(['logbook', 'log:top', 'log:project', 'log:warm-up']);
  });

  it('has the last log of a climb, and not the tries before it', () => {
    const on = { climbUuid: 'same' };
    const logs = [sent('top', 0, on), tried('second', -0.2, on), tried('first', -0.4, on)];
    expect(keysOf(suggestedClimbs(null, logs))).toEqual(['logbook', 'log:top']);
    expect(keysOf(suggestedClimbs(null, logs.slice(1)))).toEqual(['logbook', 'log:second']);
  });

  it('does not call a climb a project that they sent the same day, and leaves its row where it was', () => {
    const on = { climbUuid: 'same' };
    const logs = [tried('lap', 0, on), sent('other', -0.5), tried('again', -1, on), sent('top', -2, on)];
    expect(keysOf(suggestedClimbs(null, logs.slice(0, 3)))).toEqual(['logbook', 'log:lap', 'log:other']);
    expect(keysOf(suggestedClimbs(null, logs))).toEqual(['logbook', 'log:top', 'log:other']);
  });

  it('goes by the last try when they sent it on another day', () => {
    const on = { climbUuid: 'same' };
    const logs = [tried('today', 0, on), sent('last-week', -170, on)];
    expect(keysOf(suggestedClimbs(null, logs))).toEqual(['logbook', 'log:today']);
  });

  it('has nothing more of the climb on top, tried or sent', () => {
    const on = { climbUuid: 'same' };
    const match = sent('top', 1, on);
    const items = suggestedClimbs(match, [tried('lap', 2, on), match, tried('project', -1), tried('first', -2, on)]);
    expect(keysOf(items)).toEqual(['closest', 'log:top', 'logbook', 'log:project']);
  });

  it('is empty when they logged nothing', () => {
    expect(suggestedClimbs(null, [])).toEqual([]);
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
    const items = foundClimbs(logged([sent('mine', 0, { climbUuid: 'a' })]), [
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
    const items = foundClimbs(logged([tried('second', 0, on), tried('first', -1, on)]), [
      results('Garage', ['a', 'b']),
    ]);
    expect(keysOf(items)).toEqual(['logbook', 'log:second', 'board:Garage', 'climb:Garage:b']);
  });

  it('keeps a climb on its board when they only logged it at another angle', () => {
    const items = foundClimbs(logged([sent('mine', 0, { climbUuid: 'a', angle: 25 })]), [results('Garage', ['a'])]);
    expect(keysOf(items)).toContain('climb:Garage:a');
  });

  it('has a climb once that comes back on the next page', () => {
    const items = foundClimbs(logged([]), [results('Garage', ['a', 'b', 'b', 'c'])]);
    expect(keysOf(items)).toEqual(['board:Garage', 'climb:Garage:a', 'climb:Garage:b', 'climb:Garage:c']);
  });

  it('still offers more of a board whose first page they have logged already', () => {
    const items = foundClimbs(logged([sent('mine', 0, { climbUuid: 'a' })]), [results('Garage', ['a'], true)]);
    expect(keysOf(items)).toEqual(['logbook', 'log:mine', 'board:Garage', 'more:Garage']);
  });

  it('offers more of their own logs under those, before the boards', () => {
    const items = foundClimbs(logged([sent('mine', 0)], true), [results('Garage', ['b'], true)]);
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
});
