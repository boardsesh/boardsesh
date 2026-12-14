import type { WorkoutRunPosition } from '@boardsesh/playlist-generator';
import { canAdjustBoardAngle, type BoardAngleFields } from './boards/can-adjust-board-angle';

/** A workout stage planned at an angle the board is not at: where the session could switch to. */
export type WorkoutAngleOffer = { stageId: string; angle: number };

/**
 * The angle to offer for the climb on the wall: its stage's, when a Set angle
 * block set one, the board can change angle, and the board is not there yet.
 * Null otherwise, so a board already at the angle is never asked about.
 */
export function workoutAngleOffer(
  position: WorkoutRunPosition | null,
  board: BoardAngleFields | null | undefined,
): WorkoutAngleOffer | null {
  // A run read back from storage can carry anything, so the angle's type is checked here, where it is used.
  if (typeof position?.angle !== 'number' || !canAdjustBoardAngle(board) || position.angle === board.angle) {
    return null;
  }
  return { stageId: position.stageId, angle: position.angle };
}

// The stages this app run has already asked about, by session and stage, so a
// "Not now" is not asked again each time the queue moves within the stage.
const askedStageKeys = new Set<string>();

/** True the first time a session's stage is offered; false ever after. */
export function claimWorkoutAngleOffer(sessionId: string, offer: WorkoutAngleOffer): boolean {
  const key = `${sessionId}|${offer.stageId}|${offer.angle}`;
  if (askedStageKeys.has(key)) {
    return false;
  }
  askedStageKeys.add(key);
  return true;
}

/** Forgets every stage asked about. Tests only. */
export function resetWorkoutAngleOffersForTests(): void {
  askedStageKeys.clear();
}
