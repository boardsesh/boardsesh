import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { getBoardRenderData } from '../../board-details';
import { getMirrorHoldIds } from '../../board-render/display-frames';
import { parseSetIdsParam } from '../../create-board-holds';
import { boardSearch } from '../board-search';
import { boardsWithHolds, hasMarkedHolds } from '../marked-holds';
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

  it('is left out when nobody knows its holds', () => expect(has({ 1200: { ANY: 'exclude' } }, null)).toBe(false));
});
