import { describe, expect, it } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import { homeBoardSummary, withKnownPlace } from '../home-board-summary';

const KILTER = {
  uuid: 'board-1',
  name: 'Kilter Board Original',
  boardType: 'kilter',
  gymName: 'Sharma Climbing Gavà',
  layoutId: 1,
  sizeId: 10,
  // The server sends none: the app has the sizes itself.
  sizeName: null,
  angle: 40,
} as unknown as UserBoard;
const summary = (changes: Partial<UserBoard> = {}) => homeBoardSummary({ ...KILTER, ...changes });

describe('the name', () => {
  it('is short where the board is called after its make, with the gym beside it', () => {
    expect(summary()).toEqual({ name: 'Kilter Original', place: 'Sharma Climbing Gavà', angle: '40°' });
  });

  it('never says the gym twice', () => {
    expect(summary({ name: 'Sharma Climbing Gavà - Kilter Board Original' }).name).toBe('Kilter Original');
    expect(summary({ name: 'Sharma Climbing Gavà' })).toMatchObject({
      name: 'Sharma Climbing Gavà',
      place: '12 x 12 with kickboard',
    });
  });

  it('keeps the 2 of a Tension Board 2, which tells two boards apart', () => {
    const tension = (layoutId: number, name: string) => summary({ boardType: 'tension', layoutId, name }).name;
    expect(tension(10, 'Tension Board 2 Mirror')).toBe('Tension 2 Mirror');
    expect(tension(11, 'Tension Board 2 Spray')).toBe('Tension 2 Spray');
    expect(tension(9, 'Original Layout')).toBe('Tension Original');
    expect(summary({ layoutId: 8, name: 'Kilter Board Homewall' }).name).toBe('Kilter Homewall');
  });

  it('stays as it is when a climber named the board', () => {
    expect(summary({ name: 'The steep one' }).name).toBe('The steep one');
  });

  it('is the make of a board with no name yet', () => {
    expect(summary({ name: ' ' }).name).toMatch(/^Kilter/);
  });
});

it('says the size on a wall with no gym', () => {
  expect(summary({ gymName: null, layoutId: 8, sizeId: 17, angle: 35 })).toMatchObject({ place: '7x10', angle: '35°' });
});

it('leaves out an angle nobody set, and keeps zero', () => {
  expect(summary({ angle: null as unknown as number }).angle).toBeNull();
  expect(summary({ angle: 0 }).angle).toBe('0°');
});

it('takes the name and gym from the climber’s boards when the stored board has neither', () => {
  const stored = { ...KILTER, name: '', gymName: undefined, angle: 25 };
  expect(withKnownPlace(stored, [KILTER])).toMatchObject({ name: KILTER.name, gymName: KILTER.gymName, angle: 25 });
  expect(withKnownPlace(stored, [])).toBe(stored);
  expect(withKnownPlace(KILTER, [{ ...KILTER, name: 'Old name' }])).toBe(KILTER);
});
