// #5099: a climb must be drawn on the board it belongs to, not on whatever
// board the climber happens to have selected. Every case below is a state the
// app reaches by ordinary use — switching boards mid-session, a party peer on
// another wall, an older queue item with no board metadata at all.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { getBoardConfigForPlaylist } from '../../playlists/board-details-for-playlist';
import { formatRenderBoardLabel, resolveClimbRenderBoard, type ClimbRenderBoardClimb } from '../climb-render-board';
import { clearSprayWallRegistry, registerSprayWall, setSprayWallLoader } from '../../spray/spray-wall-registry';

function knownBoard(boardType: string, layoutId: number, angle = 40): BoardConfig {
  const config = getBoardConfigForPlaylist(boardType, layoutId);
  if (!config) {
    throw new Error(`Missing board config for ${boardType}:${layoutId}`);
  }
  return {
    boardName: config.boardName,
    layoutId: config.layoutId,
    sizeId: config.sizeId,
    setIds: config.setIds.join(','),
    angle,
  };
}

const homewallClimb: ClimbRenderBoardClimb = { boardType: 'kilter', layoutId: 8, angle: 30, frames: '' };

describe('resolveClimbRenderBoard', () => {
  it('leaves a climb from the active board on the active board, untouched', () => {
    const activeBoard = knownBoard('kilter', 1, 45);
    const result = resolveClimbRenderBoard({ boardType: 'kilter', layoutId: 1, angle: 40, frames: '' }, activeBoard);

    // Identity, not equality: the drawer memoises board-render data on this
    // object, so a fresh copy would churn the render on every queue update.
    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.fit).toBe('exact');
    expect(result?.incompatible).toBe(false);
  });

  it('draws a climb from another board model on its own board, at its own angle', () => {
    // The #5099 repro: browse the Homewall (layout 8), switch the active board
    // to the Original 12x12 (layout 1), and the carried-over climb is still a
    // Homewall climb.
    const activeBoard = knownBoard('kilter', 1, 45);
    const result = resolveClimbRenderBoard(homewallClimb, activeBoard);

    expect(result?.boardConfig.boardName).toBe('kilter');
    expect(result?.boardConfig.layoutId).toBe(8);
    // The angle the climb was graded at, not the wall the climber walked to.
    expect(result?.boardConfig.angle).toBe(30);
    expect(result?.fit).toBe('incompatible');
    expect(result?.incompatible).toBe(true);
  });

  it('draws a cross-brand climb on its own board', () => {
    const result = resolveClimbRenderBoard(
      { boardType: 'tension', layoutId: 9, angle: 35, frames: '' },
      knownBoard('kilter', 1),
    );

    expect(result?.boardConfig.boardName).toBe('tension');
    expect(result?.boardConfig.layoutId).toBe(9);
    expect(result?.incompatible).toBe(true);
  });

  it('upsizes to a larger wall on the same layout when the climb needs one', () => {
    // Same board model, but `compatibleSizeIds` says the climb was set on a
    // bigger size — the small wall would silently drop holds.
    const activeBoard: BoardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 14, setIds: '1,20', angle: 40 };
    const result = resolveClimbRenderBoard(
      { boardType: 'kilter', layoutId: 1, angle: 40, frames: '', compatibleSizeIds: [10] },
      activeBoard,
    );

    expect(result?.boardConfig.layoutId).toBe(1);
    expect(result?.boardConfig.sizeId).toBe(10);
    expect(result?.fit).toBe('upsized');
    expect(result?.incompatible).toBe(true);
  });

  it('keeps the active board when the climb fits its size list', () => {
    const activeBoard: BoardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 14, setIds: '1,20', angle: 40 };
    const result = resolveClimbRenderBoard(
      { boardType: 'kilter', layoutId: 1, angle: 40, frames: '', compatibleSizeIds: [10, 14] },
      activeBoard,
    );

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.incompatible).toBe(false);
  });

  it('fails open for a climb that carries no board metadata', () => {
    // Older queue items and party-synced climbs from before the metadata
    // round-trip. We cannot judge them; blanking them would be a regression on
    // surfaces that work today.
    const activeBoard = knownBoard('kilter', 1);
    const result = resolveClimbRenderBoard({ angle: 40, frames: 'p1145r15' }, activeBoard);

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.incompatible).toBe(false);
  });

  it('fails open for a climb that names the active board but no layout', () => {
    const activeBoard = knownBoard('kilter', 1);
    const result = resolveClimbRenderBoard({ boardType: 'kilter', angle: 40, frames: '' }, activeBoard);

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.incompatible).toBe(false);
  });

  it('fails open for a climb from another brand that names no layout', () => {
    // Without a layout the only way to place it is to GUESS one — the brand's
    // first layout, via `getDefaultRenderBoard`. That guess can land on exactly
    // the wrong-placement render this resolver exists to prevent, so a missing
    // layout stays on the active board even when the brand disagrees.
    const activeBoard = knownBoard('kilter', 1);
    const result = resolveClimbRenderBoard({ boardType: 'tension', angle: 40, frames: '' }, activeBoard);

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.fit).toBe('exact');
    expect(result?.incompatible).toBe(false);
  });

  it('fails open for a climb naming a board we cannot build render data for', () => {
    const activeBoard = knownBoard('kilter', 1);
    const result = resolveClimbRenderBoard(
      { boardType: 'not-a-board', layoutId: 999, angle: 40, frames: '' },
      activeBoard,
    );

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.incompatible).toBe(false);
  });

  // Woods is the one board whose two sizes number their holds from their OWN
  // origins — the 8x10 runs 0-484, the 12x12 runs 0-893 — so an 8x10 climb's ids
  // all exist on the 12x12 as completely different holds. Falling back to the
  // layout default (always the 12x12) would not fail to render; it would quietly
  // render a different climb. See docs/rendering/board-art-geometry.md.
  it('draws a Woods 8x10 climb on the 8x10, not on the layout default 12x12', () => {
    const result = resolveClimbRenderBoard(
      { boardType: 'woods', layoutId: 1, angle: 40, frames: '', compatibleSizeIds: [1] },
      knownBoard('kilter', 1),
    );

    expect(result?.boardConfig.boardName).toBe('woods');
    expect(result?.boardConfig.sizeId).toBe(1);
    expect(result?.incompatible).toBe(true);
  });

  it('keeps a Woods 8x10 climb off the 12x12 the climber is standing at', () => {
    // Same brand and layout, so this is the upsize/size-fit path rather than the
    // cross-model one — the answer still has to be the size the climb fits.
    const woods12x12 = { boardName: 'woods', layoutId: 1, sizeId: 2, setIds: '1', angle: 40 };
    const result = resolveClimbRenderBoard(
      { boardType: 'woods', layoutId: 1, angle: 40, frames: '', compatibleSizeIds: [1] },
      woods12x12,
    );

    expect(result?.boardConfig.sizeId).toBe(1);
  });

  it('does not guess the 12x12 for a Woods climb that names no sizes', () => {
    // No compatibility data (a legacy row, or unpopulated columns) gives no
    // Woods size to draw on, and the 12x12 would show an 8x10 climb as different
    // holds (#5241). With no board of its own, the climb stays on the active one.
    const activeBoard = knownBoard('kilter', 1);
    const result = resolveClimbRenderBoard({ boardType: 'woods', layoutId: 1, angle: 40, frames: '' }, activeBoard);

    expect(result?.boardConfig).toBe(activeBoard);
    expect(result?.incompatible).toBe(false);
    expect(resolveClimbRenderBoard({ boardType: 'woods', layoutId: 1, angle: 40, frames: '' }, null)).toBeNull();
  });

  it('resolves the climb own board when there is no active board yet', () => {
    const result = resolveClimbRenderBoard(homewallClimb, null);

    expect(result?.boardConfig.boardName).toBe('kilter');
    expect(result?.boardConfig.layoutId).toBe(8);
    expect(result?.boardConfig.angle).toBe(30);
    // Nothing to disagree with, so no board-switch prompt.
    expect(result?.incompatible).toBe(false);
  });

  it('returns null when there is neither an active board nor a resolvable one', () => {
    expect(
      resolveClimbRenderBoard({ boardType: 'not-a-board', layoutId: 999, angle: 40, frames: '' }, null),
    ).toBeNull();
    expect(resolveClimbRenderBoard(null, null)).toBeNull();
  });

  it('keeps the active board when there is no climb to place', () => {
    const activeBoard = knownBoard('kilter', 1);
    expect(resolveClimbRenderBoard(null, activeBoard)?.boardConfig).toBe(activeBoard);
  });

  it('resolves a missing spray wall without requesting its data for a passive surface', () => {
    clearSprayWallRegistry();
    const loader = vi.fn(async () => {});
    setSprayWallLoader(loader);
    try {
      const sprayBoard: BoardConfig = { boardName: 'spray', layoutId: 4200, sizeId: 4200, setIds: '1', angle: 40 };
      const sprayClimb = { boardType: 'spray', layoutId: 4200, angle: 40, frames: 'p100r1' };
      expect(resolveClimbRenderBoard(sprayClimb, sprayBoard, { loadMissingSpray: false })?.boardConfig.layoutId).toBe(
        4200,
      );
      expect(resolveClimbRenderBoard(sprayClimb, null, { loadMissingSpray: false })?.boardConfig.layoutId).toBe(4200);
      expect(loader).not.toHaveBeenCalled();
      resolveClimbRenderBoard(sprayClimb, sprayBoard);
      expect(loader).toHaveBeenCalledWith(4200);
    } finally {
      clearSprayWallRegistry();
      setSprayWallLoader(null);
    }
  });

  // #8510: the tick sheet logs at the drawn board's angle and hides the angle
  // row on a spray wall, so a wrong angle here is one the climber cannot fix.
  describe('a spray climb that does not say its angle', () => {
    const sprayClimb = { boardType: 'spray', layoutId: 4200, frames: 'p100r1', compatibleSizeIds: [4200] };

    function registerWall(angle: number | null) {
      registerSprayWall(4200, {
        wallUuid: 'wall-uuid',
        angle,
        version: 1,
        versionId: 1,
        photoWidth: 1200,
        photoHeight: 1600,
        photoUrl: 'https://private.example/photo',
        photoThumbUrl: null,
        photoExpiresAt: '2026-09-15T12:15:00.000Z',
        holds: [{ id: 100, cx: 100, cy: 200, r: 18 }],
      });
    }

    afterEach(() => {
      clearSprayWallRegistry();
    });

    it('is drawn at the wall’s own angle, not the active board’s', () => {
      registerWall(25);
      const result = resolveClimbRenderBoard(sprayClimb, knownBoard('kilter', 1, 45), { loadMissingSpray: false });

      expect(result?.boardConfig.boardName).toBe('spray');
      expect(result?.incompatible).toBe(true);
      expect(result?.boardConfig.angle).toBe(25);
    });

    it('is drawn at the wall’s own angle with no active board either', () => {
      registerWall(25);
      expect(resolveClimbRenderBoard(sprayClimb, null, { loadMissingSpray: false })?.boardConfig.angle).toBe(25);
    });

    it('keeps the active board’s angle while the wall has not said its own', () => {
      registerWall(null);
      const result = resolveClimbRenderBoard(sprayClimb, knownBoard('kilter', 1, 45), { loadMissingSpray: false });

      expect(result?.boardConfig.angle).toBe(45);
    });

    it('still prefers the angle the climb carries', () => {
      registerWall(25);
      const result = resolveClimbRenderBoard({ ...sprayClimb, angle: 30 }, knownBoard('kilter', 1, 45), {
        loadMissingSpray: false,
      });

      expect(result?.boardConfig.angle).toBe(30);
    });
  });
});

describe('formatRenderBoardLabel', () => {
  it('names the layout when the layout name already carries the brand', () => {
    // "Kilter" alone cannot tell the #5099 case apart: Homewall and Original are
    // both Kilter, and the prompt would read "Switch to Kilter" on a Kilter board.
    expect(formatRenderBoardLabel(knownBoard('kilter', 8))).toBe('Kilter Board Homewall');
    expect(formatRenderBoardLabel(knownBoard('kilter', 1))).toBe('Kilter Board Original');
  });

  it('keeps the brand when the layout name would read as a different product', () => {
    // Tension layout 9 is catalogued as "Original Layout" — on its own that
    // names no board the climber would recognise.
    expect(formatRenderBoardLabel(knownBoard('tension', 9))).toBe('Tension');
  });

  it('falls back to the brand for a board with no catalogued layout name', () => {
    expect(formatRenderBoardLabel({ ...knownBoard('kilter', 1), layoutId: 9999 })).toBe('Kilter');
  });
});
