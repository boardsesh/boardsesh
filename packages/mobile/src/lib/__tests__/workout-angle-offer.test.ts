import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkoutRunPosition } from '@boardsesh/playlist-generator';
import { claimWorkoutAngleOffer, resetWorkoutAngleOffersForTests, workoutAngleOffer } from '../workout-angle-offer';

const position = (angle?: number): WorkoutRunPosition => ({
  stageIndex: 1,
  stageCount: 2,
  stageId: 'ladder',
  kind: 'ladder',
  positionInStage: 1,
  stageSize: 6,
  remainingInStage: 5,
  ...(angle === undefined ? {} : { angle }),
});

beforeEach(() => resetWorkoutAngleOffersForTests());

describe('workoutAngleOffer', () => {
  it("offers the stage's angle while the board is somewhere else", () => {
    expect(workoutAngleOffer(position(40), { angle: 25, isAngleAdjustable: true })).toEqual({
      stageId: 'ladder',
      angle: 40,
    });
  });

  it('offers nothing when the board is already there, cannot move, or the stage set no angle', () => {
    expect(workoutAngleOffer(position(40), { angle: 40, isAngleAdjustable: true })).toBeNull();
    expect(workoutAngleOffer(position(40), { angle: 25, isAngleAdjustable: false })).toBeNull();
    expect(workoutAngleOffer(position(), { angle: 25, isAngleAdjustable: true })).toBeNull();
    expect(workoutAngleOffer(null, { angle: 25 })).toBeNull();
  });
});

describe('claimWorkoutAngleOffer', () => {
  it('asks once per session stage, so Not now is not asked again within it', () => {
    const offer = { stageId: 'ladder', angle: 40 };

    expect(claimWorkoutAngleOffer('session-1', offer)).toBe(true);
    expect(claimWorkoutAngleOffer('session-1', offer)).toBe(false);
    expect(claimWorkoutAngleOffer('session-2', offer)).toBe(true);
    expect(claimWorkoutAngleOffer('session-1', { stageId: 'volume', angle: 40 })).toBe(true);
  });
});
