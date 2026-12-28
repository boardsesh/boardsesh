import { describe, expect, it } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { HoldsFilter, UserBoard } from '@boardsesh/shared-schema';
import { getBoardRenderData } from '../../board-details';
import { getMirrorHoldIds } from '../../board-render/display-frames';
import { parseSetIdsParam } from '../../create-board-holds';
import { boardSearch } from '../board-search';
import { boardsWithHolds, hasMarkedHolds, isAmong, logsWithHolds, needsSignal } from '../marked-holds';
import { boardsAsBuilt } from '../searched-boards';

const built = (changes: Partial<UserBoard>) =>
  boardsAsBuilt([{ name: 'Garage', angle: 40, ...changes } as UserBoard])[0];
const kilter = built({ boardType: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20' });
const tension = built({ boardType: 'tension', layoutId: 9, sizeId: 1, setIds: '8' });
const woods = built({ boardType: 'woods', layoutId: 1, sizeId: 1, setIds: '1' });
const ANY = { ANY: 'include' } as const;

/** A hold of the Tension board with its other half, and one that is its own. */
function halves() {
  const { boardName, layoutId, sizeId, setIds } = tension.config;
  const geometry = getBoardRenderData({ boardName, layoutId, sizeId, setIds: parseSetIdsParam(setIds) });
  const pairs = [...getMirrorHoldIds(geometry!)];
  return { pair: pairs.find(([one, other]) => one !== other)!, middle: pairs.find(([one, other]) => one === other) };
}

describe('where climbs with the marked holds are looked up', () => {
  it('is once on a board that has no mirror', () => {
    expect(boardsWithHolds({ board: kilter, holds: { 1100: ANY } })).toEqual([{ ...kilter, holds: { 1100: ANY } }]);
  });

  it('is a second time with the marks turned around where a climb can be up mirrored', () => {
    const [one, other] = halves().pair;
    const [asSaved, turned, ...more] = boardsWithHolds({ board: tension, holds: { [one]: ANY } });
    expect([asSaved.holds, asSaved.isMirror, more]).toEqual([{ [one]: ANY }, undefined, []]);
    expect([turned.holds, turned.isMirror]).toEqual([{ [other]: ANY }, true]);
    expect(turned.key).not.toBe(asSaved.key);
  });

  it('is once when the marks are the same both ways round', () => {
    const [one, other] = halves().pair;
    expect(boardsWithHolds({ board: tension, holds: { [one]: ANY, [other]: ANY } })).toHaveLength(1);
  });

  it('is twice when the same holds are something else the other way round', () => {
    const [one, other] = halves().pair;
    const holds: HoldsFilter = { [one]: { STARTING: 'include' }, [other]: { FINISH: 'include' } };
    expect(boardsWithHolds({ board: tension, holds }).map((board) => board.holds)).toEqual([
      holds,
      { [one]: { FINISH: 'include' }, [other]: { STARTING: 'include' } },
    ]);
  });
});

describe('what is asked of the board', () => {
  it('has the holds, and a name if there is one, among boulders and routes', () => {
    expect(boardSearch({ ...kilter, holds: { 1100: ANY } }, 'slab', 2)).toMatchObject({
      name: 'slab',
      page: 2,
      boulders: true,
      routes: true,
      holdsFilter: { 1100: ANY },
    });
    expect(boardSearch(kilter, 'slab', 0).holdsFilter).toBeUndefined();
  });

  it('is every angle on a board where each climb has only one', () => {
    expect(boardSearch({ ...woods, holds: { 1: ANY } }, '', 0).crossAngleStats).toBe(true);
    // A name does that by itself there, and the other boards have a climb at every angle.
    expect(boardSearch(kilter, 'slab', 0).crossAngleStats).toBeFalsy();
    expect(boardSearch({ ...kilter, holds: { 1100: ANY } }, '', 0).crossAngleStats).toBeFalsy();
  });
});

describe('a climb that the phone already has', () => {
  const frames = 'p1100r12p1200r13p1300r14';
  const has = (holds: Parameters<typeof hasMarkedHolds>[1]['holds'], own: string | null = frames) =>
    hasMarkedHolds(own, { ...kilter, holds });

  it('needs every mark, as whatever it is marked', () => {
    expect(has({ 1100: ANY, 1200: ANY })).toBe(true);
    expect(has({ 1100: ANY, 1201: ANY })).toBe(false);
    expect(has({ 1100: { STARTING: 'include' } })).toBe(true);
    expect(has({ 1200: { STARTING: 'include' } })).toBe(false);
  });

  it('is left out for a hold it must not have', () => {
    expect(has({ 1100: ANY, 1200: { ANY: 'exclude' } })).toBe(false);
    expect(has({ 1100: ANY, 1200: { FINISH: 'exclude' } })).toBe(true);
  });

  it('needs one of the two when a hold is marked as both', () => {
    const either = { HAND: 'include', FOOT: 'include' } as const;
    expect([has({ 1200: either }), has({ 1100: either })]).toEqual([true, false]);
    expect(has({ 1200: { HAND: 'exclude', FOOT: 'exclude' } })).toBe(false);
  });

  it('is left out when nobody knows its holds', () => expect(has({ 1200: { ANY: 'exclude' } }, null)).toBe(false));
});

describe('a climb that was up mirrored', () => {
  const [one, other] = halves().pair;
  const up = (hold: number, isMirror: boolean) =>
    ({ boardType: 'tension', layoutId: 9, isMirror, frames: `p${hold}r1` }) as AscentFeedItem;

  it('is told apart when the marks are other holds that way', () => {
    const boards = boardsWithHolds({ board: tension, holds: { [one]: ANY } });
    const logs = [up(one, false), up(one, true), up(other, true), up(other, false)];
    expect(logsWithHolds(logs, boards)).toEqual([logs[0], logs[2]]);
    const results = boards.map((board) => ({ board, climbs: board.isMirror ? [{ uuid: 'turned' }] : [] }));
    const climb = { boardName: 'tension', climbUuid: 'turned' };
    expect([true, false].map((isMirror) => isAmong(results, { ...climb, isMirror }))).toEqual([true, false]);
  });

  it('counts as much when they are the same both ways', () => {
    const boards = boardsWithHolds({ board: tension, holds: { [one]: ANY, [other]: ANY } });
    const both = { ...up(one, true), frames: `p${one}r1p${other}r2` };
    expect(logsWithHolds([both], boards)).toEqual([both]);
    const results = [{ board: boards[0], climbs: [{ uuid: 'same' }] }];
    expect(isAmong(results, { boardName: 'tension', climbUuid: 'same', isMirror: true })).toBe(true);
  });
});

it('leaves out logs from the other size of a Woods board, where the numbers are other holds', () => {
  const log = (sizeId: number) =>
    ({ boardType: 'woods', layoutId: 1, isMirror: false, frames: 'p1r1', renderBoard: { sizeId } }) as AscentFeedItem;
  const frames = [log(1), log(2)];
  expect(logsWithHolds(frames, [{ ...woods, holds: {} }])).toEqual([frames[0]]);
});

it('needs a signal for what a hold is for, and not for which holds there are', () => {
  expect(needsSignal({ 1: ANY, 2: { ANY: 'exclude' } })).toBe(false);
  expect(needsSignal({ 1: ANY, 2: { FOOT: 'include' } })).toBe(true);
});
