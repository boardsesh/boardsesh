import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../../../providers/drawer-host-provider';
import { getBoardConfigForPlaylist } from '../../../lib/playlists/board-details-for-playlist';
import { creatorDraftEditBoard, creatorDraftRowBoard } from '../creator-draft-board';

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

// A draft picked on the creator's My climbs shelf opens the way My climbs ›
// Drafts opens it: on its own board, at the angle it was saved at.
describe('creatorDraftEditBoard', () => {
  it('keeps a draft from the board on screen on that board, at the draft’s angle', () => {
    const editorBoard = knownBoard('kilter', 1, 45);
    const target = creatorDraftEditBoard({ boardType: 'kilter', layoutId: 1, angle: 30, frames: '' }, editorBoard);
    expect(target).toMatchObject({
      boardName: 'kilter',
      layoutId: 1,
      sizeId: editorBoard.sizeId,
      setIds: editorBoard.setIds,
      angle: 30,
    });
  });

  it('opens a draft from another brand on its own board', () => {
    const target = creatorDraftEditBoard(
      { boardType: 'tension', layoutId: 9, angle: 25, frames: '' },
      knownBoard('kilter', 1, 45),
    );
    expect(target.boardName).toBe('tension');
    expect(target.layoutId).toBe(9);
    expect(target.angle).toBe(25);
  });

  it('opens a draft from another layout of the same brand on that layout', () => {
    const target = creatorDraftEditBoard(
      { boardType: 'kilter', layoutId: 8, angle: 20, frames: '' },
      knownBoard('kilter', 1, 45),
    );
    expect(target.layoutId).toBe(8);
    expect(target.angle).toBe(20);
  });

  it('prefers the climber’s own saved board for the draft’s layout', () => {
    const homewall = knownBoard('kilter', 8);
    const target = creatorDraftEditBoard(
      {
        boardType: 'kilter',
        layoutId: 8,
        angle: 35,
        frames: '',
        renderBoard: { layoutId: 8, sizeId: homewall.sizeId, setIds: homewall.setIds.split(',').map(Number) },
      },
      knownBoard('kilter', 1, 45),
    );
    expect(target).toMatchObject({ boardName: 'kilter', layoutId: 8, sizeId: homewall.sizeId, angle: 35 });
  });
});

describe('creatorDraftRowBoard', () => {
  it('draws a draft that fits the board on screen on that very board', () => {
    const editorBoard = knownBoard('kilter', 1, 45);
    expect(creatorDraftRowBoard({ boardType: 'kilter', layoutId: 1, angle: 30, frames: '' }, editorBoard)).toBe(
      editorBoard,
    );
  });
});
