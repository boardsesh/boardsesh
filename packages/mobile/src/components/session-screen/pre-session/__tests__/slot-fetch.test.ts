import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { poolKeyForSlot, slotFetchContext } from '../slot-fetch';
import type { PreviewFetchContext, PreviewSlot } from '../workout-preview-pool';

const ctx: PreviewFetchContext = {
  board: { boardType: 'moonboard', layoutId: 1, sizeId: 1, setIds: '1', angle: 25 } as UserBoard,
  isAuthenticated: true,
};
const slot = (angle?: number): PreviewSlot => ({
  grade: 18,
  section: 'main',
  index: 0,
  ...(angle === undefined ? {} : { angle }),
});

describe('poolKeyForSlot', () => {
  it('keys a slot with an angle apart from one without, and leaves the old key alone', () => {
    expect(poolKeyForSlot(slot())).toBe('18|unfiltered');
    expect(poolKeyForSlot(slot(40))).toBe('18|unfiltered@40');
  });
});

describe('slotFetchContext', () => {
  it("fetches at the slot's angle, without touching the board it was given", () => {
    expect(slotFetchContext(ctx, slot(40)).board.angle).toBe(40);
    expect(ctx.board.angle).toBe(25);
    expect(slotFetchContext(ctx, slot()).board).toBe(ctx.board);
  });
});
