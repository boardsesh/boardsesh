import { describe, expect, it } from 'vitest';
import { getBoardAspectRatio } from '../../../lib/board-details';
import { coverRenderBox, heroRenderSlotWidth } from '../playlist-cover-layout';

const HOMEWALL_7X10 = { boardName: 'kilter' as const, layoutId: 8, sizeId: 17, setIds: '26,27' };
const HOMEWALL_10X10 = { ...HOMEWALL_7X10, sizeId: 21 };

describe('coverRenderBox', () => {
  it('keeps each board’s shape and touches the area on one side', () => {
    const boards = [
      HOMEWALL_7X10,
      HOMEWALL_10X10,
      { boardName: 'moonboard' as const, layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10' },
    ];
    for (const board of boards) {
      const aspect = getBoardAspectRatio({ ...board, setIds: board.setIds.split(',').map(Number) });
      const box = coverRenderBox(board, 117, 160);
      if (!box) {
        throw new Error(`no box for ${board.boardName}`);
      }
      expect(box.width).toBeLessThanOrEqual(117);
      expect(box.height).toBeLessThanOrEqual(160);
      expect(box.width === 117 || box.height === 160).toBe(true);
      expect(Math.abs(box.width / box.height - aspect)).toBeLessThan(0.02);
    }
  });

  it('fits a squarer board to the width, leaving ground above and below', () => {
    const aspect = getBoardAspectRatio({ ...HOMEWALL_10X10, setIds: [26, 27] });
    expect(aspect).toBeGreaterThan(117 / 160);
    const box = coverRenderBox(HOMEWALL_10X10, 117, 160);
    expect(box?.width).toBe(117);
    expect(box?.height).toBe(Math.floor(117 / aspect));
    expect(box?.height).toBeLessThan(160);
  });

  it('has no box before there is room', () => {
    expect(coverRenderBox(HOMEWALL_7X10, 0, 160)).toBeNull();
  });
});

describe('heroRenderSlotWidth', () => {
  it('keeps 8pt between the three renders and 16pt of colour either side', () => {
    // 370pt hero on a 402pt phone: (370 − 48) / 3.
    expect(heroRenderSlotWidth(370)).toBe(107);
  });

  it('never grows past a 160 card’s render, and never below nothing', () => {
    expect(heroRenderSlotWidth(800)).toBe(117);
    expect(heroRenderSlotWidth(0)).toBe(0);
  });
});
