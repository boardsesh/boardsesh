import { describe, expect, it } from 'vitest';
import { STORY_BOARDS } from '../../../dev/fixtures/boards';
import { coverClimbLights } from '../cover-climb-lights';

describe('coverClimbLights', () => {
  it('places every lit hold on its board as shares of the board’s width and height', () => {
    const { board, climbs } = STORY_BOARDS['kilter-original-12x12'];
    const lights = coverClimbLights({
      climbUuid: climbs[0].uuid,
      frames: climbs[0].frames,
      boardName: board.boardName,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: board.setIds,
    });
    const holdCount = new Set([...climbs[0].frames.matchAll(/p(\d+)r/g)].map((marker) => marker[1])).size;
    expect(lights).toHaveLength(holdCount);
    for (const light of lights ?? []) {
      expect(light.u).toBeGreaterThanOrEqual(0);
      expect(light.u).toBeLessThanOrEqual(1);
      expect(light.v).toBeGreaterThanOrEqual(0);
      expect(light.v).toBeLessThanOrEqual(1);
      expect(light.r).toBeGreaterThan(0);
    }
  });

  it('is null for a board whose holds are not on the phone', () => {
    expect(
      coverClimbLights({
        climbUuid: 'spray-climb',
        frames: 'p1r42',
        boardName: 'spray',
        layoutId: 990001,
        sizeId: 990001,
        setIds: '1',
      }),
    ).toBeNull();
  });
});
