import { GHOST_AT_REST } from '@boardsesh/video-compare';
import { describe, expect, it } from 'vitest';
import { ghostAfter, NO_TOUCH, nudgeGhost, type GhostNudge } from '../place-ghost';

const frame = { left: 20, top: 0, width: 300, height: 400 };

describe('ghostAfter', () => {
  it('follows one finger', () => {
    expect(ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, moved: { x: 30, y: -40 } })).toEqual({
      ...GHOST_AT_REST,
      x: 0.1,
      y: -0.1,
    });
  });

  it('keeps the spot between two fingers where it is while it grows and turns', () => {
    const from = { x: 0.1, y: 0.05, scale: 1.2, turn: 10 };
    // The fingers land on a hold 60 right of and 30 above the middle of the frame.
    const focus = { x: frame.left + 150 + 60, y: 200 - 30 };
    const after = ghostAfter(frame, from, { ...NO_TOUCH, pinch: 1.5, turned: 25, focus });
    const pointOnVideo = (placement: typeof from) => {
      const [dx, dy] = [60 - placement.x * 300, -30 - placement.y * 400];
      const back = (-placement.turn * Math.PI) / 180;
      return [
        (dx * Math.cos(back) - dy * Math.sin(back)) / placement.scale,
        (dx * Math.sin(back) + dy * Math.cos(back)) / placement.scale,
      ];
    };
    const [before, now] = [pointOnVideo(from), pointOnVideo(after)];
    expect(after).toMatchObject({ turn: 35 });
    expect(after.scale).toBeCloseTo(1.8);
    expect(now[0]).toBeCloseTo(before[0]);
    expect(now[1]).toBeCloseTo(before[1]);
  });

  it('stays level through the small turn every pinch has', () => {
    expect(ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, turned: 2.5 }).turn).toBe(0);
    expect(ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, turned: -8 }).turn).toBe(-8);
  });

  it('keeps a small turn made with the buttons while one finger moves it', () => {
    const tilted = nudgeGhost(nudgeGhost(GHOST_AT_REST, 'turnRight'), 'turnRight');
    expect(ghostAfter(frame, tilted, { ...NO_TOUCH, moved: { x: 30, y: 0 } })).toMatchObject({ x: 0.1, turn: 2 });
  });

  it('can not be lost or pinched away', () => {
    const lost = ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, moved: { x: 9999, y: -9999 }, pinch: 0.001 });
    expect(lost).toMatchObject({ x: 0.9, y: -0.9, scale: 0.4 });
  });
});

describe('nudgeGhost', () => {
  it.each([
    ['left', 'right'],
    ['up', 'down'],
    ['bigger', 'smaller'],
    ['turnLeft', 'turnRight'],
  ] satisfies [GhostNudge, GhostNudge][])('undoes %s with %s', (there, back) => {
    const moved = nudgeGhost(GHOST_AT_REST, there);
    expect(moved).not.toEqual(GHOST_AT_REST);
    const returned = nudgeGhost(moved, back);
    expect(returned.x).toBeCloseTo(0);
    expect(returned.y).toBeCloseTo(0);
    expect(returned.scale).toBeCloseTo(1);
    expect(returned.turn).toBeCloseTo(0);
  });
});
