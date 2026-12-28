import { afterEach, describe, expect, it, vi } from 'vitest';

const { login, wall } = vi.hoisted(() => ({ login: { generation: 1 }, wall: { version: 'photo' } }));
vi.mock('../../auth-store', () => ({ captureAuthCredentialGeneration: () => login.generation }));
vi.mock('../../board-geometry-adapters', () => ({ getBoardGeometryVersion: () => wall.version }));

import type { LineUp } from '../board-line-up';
import { forgetLineUp, rememberedLineUp, rememberLineUp } from '../line-up-memory';

const garage = { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40 } as const;
const corners: LineUp['board'] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const lineUp: LineUp = { board: corners, frame: corners };
const UPRIGHT = 16 / 9;

afterEach(() => {
  login.generation += 1;
});

describe('where the board was in the last video', () => {
  it('is kept for that board and that shape of video, at any angle', () => {
    rememberLineUp(garage, UPRIGHT, lineUp);
    expect(rememberedLineUp({ ...garage, angle: 25 }, UPRIGHT)).toBe(lineUp);
    expect(rememberedLineUp(garage, 9 / 16)).toBeUndefined();
    expect(rememberedLineUp({ ...garage, sizeId: 10 }, UPRIGHT)).toBeUndefined();
  });

  it('is gone when they start over, or when the wall gets another picture', () => {
    rememberLineUp(garage, UPRIGHT, lineUp);
    wall.version = 'art';
    expect(rememberedLineUp(garage, UPRIGHT)).toBeUndefined();
    wall.version = 'photo';
    expect(rememberedLineUp(garage, UPRIGHT)).toBe(lineUp);
    forgetLineUp(garage, UPRIGHT);
    expect(rememberedLineUp(garage, UPRIGHT)).toBeUndefined();
  });

  it('is gone for the next account', () => {
    rememberLineUp(garage, UPRIGHT, lineUp);
    login.generation += 1;
    expect(rememberedLineUp(garage, UPRIGHT)).toBeUndefined();
  });
});
