import { describe, expect, it } from 'vitest';
import type { BoardConfig } from '../../../components/play-drawer/play-drawer-types';
import { playerShownAngle, resolvePlayerBoard } from '../../../components/play-drawer/player-angle';
import {
  boardAtClimbAngle,
  boardAtPickedAngle,
  climbAtAngle,
  isPickedAngle,
  openPreviewAtClimb,
  playlistPageAngle,
} from '../board-angle-rule';
import { resolveClimbRenderBoard } from '../climb-render-board';

// The Homewall, opened from a list on a climb set at 25 while another board is the climber's own.
const CHOSEN: BoardConfig = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 25 };
const FOLLOWING: BoardConfig = { ...CHOSEN, angleFollowsClimb: true };
const climbAt = (angle: number | null) => ({ boardType: 'kilter', layoutId: 8, frames: '', angle }) as const;

describe('boardAtClimbAngle', () => {
  it('leaves a board whose angle was chosen alone, as the same object', () => {
    expect(boardAtClimbAngle(CHOSEN, climbAt(50))).toBe(CHOSEN);
  });

  it("takes the climb's angle where the board follows its climbs, and drops the rule", () => {
    expect(boardAtClimbAngle(FOLLOWING, climbAt(50))).toEqual({ ...CHOSEN, angle: 50 });
    expect(boardAtClimbAngle(FOLLOWING, climbAt(0))).toEqual({ ...CHOSEN, angle: 0 });
  });

  it.each([null, undefined, {}, climbAt(null)])('keeps the board angle for a climb without one (%o)', (climb) => {
    expect(boardAtClimbAngle(FOLLOWING, climb)).toEqual(CHOSEN);
  });

  it("keeps a spray wall's angle: a climb nobody logged carries the server default", () => {
    const wall = { ...FOLLOWING, boardName: 'spray', angle: 20 };
    expect(boardAtClimbAngle(wall, climbAt(40)).angle).toBe(20);
  });
});

describe('resolveClimbRenderBoard on a board that follows its climbs', () => {
  // The fault: a second climb of the list was drawn at the first one's angle.
  it('draws two climbs of one board at 25 and 50, in either order', () => {
    const angles = [25, 50, 25].map((angle) => resolveClimbRenderBoard(climbAt(angle), FOLLOWING));
    expect(angles.map((resolved) => resolved?.boardConfig.angle)).toEqual([25, 50, 25]);
    expect(angles.map((resolved) => resolved?.fit)).toEqual(['exact', 'exact', 'exact']);
    expect(angles.every((resolved) => resolved?.boardConfig.angleFollowsClimb === undefined)).toBe(true);
  });

  it('draws both at the angle picked for the board', () => {
    const picked = boardAtPickedAngle(FOLLOWING, 40);
    expect(resolveClimbRenderBoard(climbAt(25), picked)?.boardConfig).toBe(picked);
    expect(resolveClimbRenderBoard(climbAt(50), picked)?.boardConfig).toBe(picked);
  });

  it('keeps the angle of a climb that needs a bigger wall of the same model', () => {
    const smallWall: BoardConfig = { ...FOLLOWING, layoutId: 1, sizeId: 14, setIds: '1,20' };
    const resolved = resolveClimbRenderBoard({ ...climbAt(50), layoutId: 1, compatibleSizeIds: [10] }, smallWall);
    expect(resolved).toMatchObject({ fit: 'upsized', boardConfig: { sizeId: 10, angle: 50 } });
    expect(resolved?.boardConfig.angleFollowsClimb).toBeUndefined();
  });
});

describe('picking an angle', () => {
  it('sets the angle and ends the rule', () => {
    expect(boardAtPickedAngle(FOLLOWING, 40)).toEqual({ ...CHOSEN, angle: 40 });
    expect(boardAtPickedAngle(CHOSEN, 40)).toEqual({ ...CHOSEN, angle: 40 });
  });

  it('counts the board angle as picked only once somebody chose it', () => {
    expect(isPickedAngle(CHOSEN, 25)).toBe(true);
    expect(isPickedAngle(CHOSEN, 40)).toBe(false);
    // On a climb at 50, picking the tapped climb's 25 is a real change.
    expect(isPickedAngle(FOLLOWING, 25)).toBe(false);
  });
});

describe('the player', () => {
  it('follows the climbs of a preview and never those of the queue', () => {
    expect(resolvePlayerBoard(FOLLOWING, true)).toBe(FOLLOWING);
    expect(resolvePlayerBoard(FOLLOWING, false)).toEqual(CHOSEN);
    expect(resolvePlayerBoard(CHOSEN, true)).toBe(CHOSEN);
    expect(resolvePlayerBoard(CHOSEN, false)).toBe(CHOSEN);
  });

  it('shows the MiniPlayer the angle on screen', () => {
    expect(playerShownAngle(FOLLOWING, climbAt(50))).toBe(50);
    expect(playerShownAngle(FOLLOWING, null)).toBe(25);
    expect(playerShownAngle(CHOSEN, climbAt(50))).toBe(25);
  });

  // A list opened on a spray wall, then a Kilter climb swiped to: the player
  // draws it on its own board at its own angle, and the pill has to agree.
  it('shows the MiniPlayer the angle of a climb from another board than the one opened', () => {
    const wall = { ...FOLLOWING, boardName: 'spray', layoutId: 9001, angle: 20 };
    const drawnAt = resolveClimbRenderBoard(climbAt(50), wall, { loadMissingSpray: false })?.boardConfig.angle;
    expect(drawnAt).toBe(50);
    expect(playerShownAngle(wall, climbAt(50))).toBe(drawnAt);
  });
});

describe('climbAtAngle', () => {
  it('puts a similar climb at the angle its strip was read for, and leaves it alone without one', () => {
    const similar = climbAt(null);
    expect(climbAtAngle(similar, 50)).toEqual({ ...similar, angle: 50 });
    expect(climbAtAngle(similar, undefined)).toBe(similar);
  });
});

describe('openPreviewAtClimb', () => {
  const own = { boardType: 'tension', layoutId: 9, angle: 40 };
  const nowhereHere = { keys: new Set<string>(), listingKnown: true };
  const newest = { uuid: 'twice', angle: 25 };
  const tapped = { uuid: 'twice', angle: 50 };
  const other = { uuid: 'other', angle: 30 };

  it('walks the tapped climb in the place of the same climb at another angle', () => {
    const opened = openPreviewAtClimb({ board: CHOSEN, climb: tapped, climbs: [other, newest] }, own, nowhereHere);
    expect(opened).toEqual({ board: { ...FOLLOWING, angle: 50 }, climbs: [other, tapped] });
  });

  it('keeps the list as the same array when the tapped climb is already in it, or not at all', () => {
    for (const climbs of [[other, tapped], [other]]) {
      expect(openPreviewAtClimb({ board: CHOSEN, climb: tapped, climbs }, own, nowhereHere).climbs).toBe(climbs);
    }
  });

  it('changes nothing for climbs that can go up here', () => {
    const climbs = [other, newest];
    const atThisGym = { keys: new Set(['kilter:8']), listingKnown: true };
    const opened = openPreviewAtClimb({ board: CHOSEN, climb: tapped, climbs }, own, atThisGym);
    expect(opened).toEqual({ board: { ...CHOSEN, angle: 50 }, climbs });
    expect(opened.climbs).toBe(climbs);
  });
});

describe('playlistPageAngle', () => {
  it('asks for the chosen angle', () => {
    expect(playlistPageAngle(CHOSEN, { boardType: 'tension', angle: 40 })).toBe(25);
  });

  it('asks as the list itself did: the own angle for the own board type, else none', () => {
    expect(playlistPageAngle(FOLLOWING, { boardType: 'kilter', angle: 40 })).toBe(40);
    expect(playlistPageAngle(FOLLOWING, { boardType: 'tension', angle: 40 })).toBeUndefined();
    expect(playlistPageAngle(FOLLOWING, null)).toBeUndefined();
  });
});
