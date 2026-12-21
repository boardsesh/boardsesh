import { describe, it, expect } from 'vitest';
import type { CompSetupRung } from '@boardsesh/graphql/operations/comps';
import { buildLadderItems } from '../comp-ladder-items';

function rung(uuid: string, position: number, spareOf: string | null = null): CompSetupRung {
  return {
    uuid,
    position,
    climbUuid: `climb-${uuid}`,
    mirrored: false,
    gradeLabel: null,
    state: 'pending',
    spareOfRungUuid: spareOf,
    climbName: uuid,
    frames: 'p1r12',
  };
}

describe('buildLadderItems', () => {
  it('orders main climbs by position with each spare straight after its climb', () => {
    const items = buildLadderItems({
      rungs: [rung('c', 3), rung('a', 1), rung('b-spare', 2, 'b'), rung('b', 2)],
    });
    expect(items.map((item) => item.key)).toEqual(['a', 'b', 'b-spare', 'c']);
    expect(items.map((item) => item.mainIndex)).toEqual([0, 1, null, 2]);
    expect(items[2].spareOf?.uuid).toBe('b');
  });

  it('offers Move up, Move down and Add spare only where the server takes them', () => {
    const items = buildLadderItems({
      rungs: [rung('a', 1), rung('b', 2), rung('b-1', 2, 'b'), rung('b-2', 2, 'b'), rung('b-3', 2, 'b'), rung('c', 3)],
    });
    const flags = items.map((item) => [item.key, item.canMoveUp, item.canMoveDown, item.canAddSpare]);
    expect(flags).toEqual([
      ['a', false, true, true],
      ['b', true, true, false],
      ['b-1', false, false, false],
      ['b-2', false, false, false],
      ['b-3', false, false, false],
      ['c', true, false, true],
    ]);
  });

  it('draws the ladder as one grouped card', () => {
    expect(buildLadderItems({ rungs: [rung('a', 1)] }).map((item) => item.position)).toEqual(['only']);
    expect(
      buildLadderItems({ rungs: [rung('a', 1), rung('b', 2), rung('c', 3)] }).map((item) => item.position),
    ).toEqual(['first', 'middle', 'last']);
  });

  it('leaves out a spare whose climb is no longer on the ladder', () => {
    const items = buildLadderItems({ rungs: [rung('a', 1), rung('orphan', 2, 'gone')] });
    expect(items.map((item) => item.key)).toEqual(['a']);
  });

  it('is empty for an empty ladder', () => {
    expect(buildLadderItems({ rungs: [] })).toEqual([]);
  });
});
