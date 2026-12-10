// Spray wall telemetry (epic #5346, SW-17): the add-a-wall funnel, and the reset
// that opens it on a clone of a wall.
//
// The contract, one paragraph, mirrors board-render-events.ts:
//
//  * Names live in `SHARED_EVENTS` (events.ts) — SW-09 and SW-13 put them
//    there, and the prose beside each name is still the definition of what the
//    event means. What this file adds is the PROPERTIES, typed, so a call site
//    cannot invent a field or drop one.
//  * Builders return `{ name, properties }` TOGETHER, so a caller cannot pair
//    one event's props with another event's name.
//  * **Outcomes, not gestures.** PostHog is past the 1M-event tier
//    (`docs/posthog-cost-audit`-era rule), so every event here fires once per
//    wall per step — picking the photo, the upload landing, detection settling,
//    the holds being saved, a reset started, used holds removed, a broken
//    climb remixed. Nothing fires
//    per tap, per frame, or per hold.
//  * **Nothing identifies the wall or what is on it.** No photo, no URI, no
//    file name, no wall name, no gym, no hold coordinates, no free text. A wall
//    photograph is the inside of somebody's home; the only thing worth counting
//    is how many holds there were and whether the step worked. The types below
//    are the enforcement: every field is a number, a boolean, or a member of a
//    closed string union.
//  * `Board Created` with `boardType: 'spray'` closes the add funnel and is the
//    SAME event every other board type fires — a spray-only variant would hide
//    walls from every board-creation number we already watch, so there is no
//    builder for it here. A wall built through a reset says so with
//    `isReset`, so activation numbers can leave clones out.
//
// Full contract and the rollout gates read off these: `docs/product/spray-walls.md`
// ("Telemetry" and "Rolling the flag out").

import { SHARED_EVENTS } from './events';

/** A name paired with the exact properties that name expects. */
export type SprayWallPayload<TName extends string, TProperties extends Record<string, number | boolean | string>> = {
  name: TName;
  properties: TProperties;
};

/** Where the photograph came from. The two feel different on a slow phone. */
export type SprayPhotoSource = 'camera' | 'library';

export type SprayWallPhotoPickedProps = { source: SprayPhotoSource };

export function sprayWallPhotoPicked(
  source: SprayPhotoSource,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallPhotoPicked, SprayWallPhotoPickedProps> {
  return { name: SHARED_EVENTS.SprayWallPhotoPicked, properties: { source } };
}

export type SprayUploadOutcome = 'ok' | 'failed';

export type SprayWallUploadFinishedProps = {
  outcome: SprayUploadOutcome;
  durationMs: number;
  /**
   * Whether the upload could report bytes, or fell back to an indeterminate
   * bar. The two feel different to a climber on a slow link, and only one of
   * them is fixable.
   */
  determinate: boolean;
  /** 1 for the first try. A retry is a different population; never pool them. */
  attempt: number;
  /**
   * Whether the climber cropped the photo before uploading it ("Crop or rotate"
   * on the photo step). Omitted by clients that predate the step, so read a
   * missing value as unknown, not as false.
   */
  cropped?: boolean;
  /** Whether they turned it a quarter turn or more. Same omission rule as `cropped`. */
  rotated?: boolean;
};

export function sprayWallUploadFinished(
  properties: SprayWallUploadFinishedProps,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallUploadFinished, SprayWallUploadFinishedProps> {
  return { name: SHARED_EVENTS.SprayWallUploadFinished, properties };
}

/**
 * How the on-device detector finished.
 *
 * `unavailable` is the no-model branch — no inference runtime in this binary, or
 * the weights would not download — and it is a SUCCESS for the flow: the climber
 * lands in the editor in manual mode. Read it against `ok` to see what fraction
 * of the fleet is placing every hold by hand.
 */
export type SprayDetectionOutcome = 'ok' | 'unavailable' | 'failed';

export type SprayWallDetectionFinishedProps = {
  outcome: SprayDetectionOutcome;
  /** How many holds the detector proposed. 0 for every non-`ok` outcome. */
  candidateCount: number;
  durationMs: number;
};

export function sprayWallDetectionFinished(
  properties: SprayWallDetectionFinishedProps,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallDetectionFinished, SprayWallDetectionFinishedProps> {
  return { name: SHARED_EVENTS.SprayWallDetectionFinished, properties };
}

export type SprayHoldsReviewedProps = {
  /** Recorded together with the saved count; older clients omit it. */
  candidateCount?: number;
  /** What the review step actually saved — the number the detector is judged on. */
  holdCount: number;
  /**
   * Whether the detector had proposed anything at all. Without it a wall placed
   * entirely by hand and a wall whose every suggestion was accepted are the same
   * row, and the detection-quality gate below would read them as one population.
   */
  hadCandidates: boolean;
};

export function sprayHoldsReviewed(
  properties: SprayHoldsReviewedProps,
): SprayWallPayload<typeof SHARED_EVENTS.SprayHoldsReviewed, SprayHoldsReviewedProps> {
  return { name: SHARED_EVENTS.SprayHoldsReviewed, properties };
}

/**
 * Which part of the post-publish bind did not finish. `navigate` is the dismiss
 * that was dispatched and did not land; the other three ran past their deadline.
 */
export type SprayBindStage = 'visibility' | 'fetch_board' | 'bind' | 'navigate';

export type SprayWallBindStalledProps = {
  stage: SprayBindStage;
  /** From the publish landing to the moment the stall was called. */
  elapsedMs: number;
};

export function sprayWallBindStalled(
  properties: SprayWallBindStalledProps,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallBindStalled, SprayWallBindStalledProps> {
  return { name: SHARED_EVENTS.SprayWallBindStalled, properties };
}

/**
 * Where the owner confirmed a reset: the wall sheet's "Reset this wall" row, or
 * the edit screen's "Reset wall with a new photo" under a photo too skewed for
 * a generated look.
 */
export type SprayResetSurface = 'board_sheet' | 'board_edit';

export type SprayWallResetStartedProps = { source: SprayResetSurface };

/**
 * The owner confirmed "Reset this wall?": once per confirm tap, never from the
 * wizard (reopening an unfinished reset or starting it over fires nothing).
 * Against `Board Created` with `isReset: true` it reads as confirms per
 * completed reset.
 */
export function sprayWallResetStarted(
  source: SprayResetSurface,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallResetStarted, SprayWallResetStartedProps> {
  return { name: SHARED_EVENTS.SprayWallResetStarted, properties: { source } };
}

export type SprayWallHoldsRemovedInUseProps = {
  /** How many holds the confirm was about. Never which. */
  holdCount: number;
  /** Published climbs that use them; 0 when the usage read failed. */
  publishedClimbCount: number;
  /** False when the usage read failed and the confirm used its generic wording. */
  usageKnown: boolean;
};

/** The owner confirmed removing (or moving) holds that published climbs use. */
export function sprayWallHoldsRemovedInUse(
  properties: SprayWallHoldsRemovedInUseProps,
): SprayWallPayload<typeof SHARED_EVENTS.SprayWallHoldsRemovedInUse, SprayWallHoldsRemovedInUseProps> {
  return { name: SHARED_EVENTS.SprayWallHoldsRemovedInUse, properties };
}

/** Which surface offered the remix. One today; a union so a second is legible. */
export type SprayRemixSurface = 'play_drawer';

export type ClimbRemixedFromBrokenProps = {
  /** Holds this climb lost. Never which holds. */
  lostHoldCount: number;
  source: SprayRemixSurface;
};

/** A climber took the Remix on a climb that lost a hold. */
export function climbRemixedFromBroken(
  properties: ClimbRemixedFromBrokenProps,
): SprayWallPayload<typeof SHARED_EVENTS.ClimbRemixedFromBroken, ClimbRemixedFromBrokenProps> {
  return { name: SHARED_EVENTS.ClimbRemixedFromBroken, properties };
}

/**
 * The ratio the flag rollout is gated on (`docs/operations/feature-flags.md`).
 *
 * Exported as functions rather than written into a dashboard description so the
 * numbers in the doc and the numbers in the code cannot drift, and so a reader
 * can see exactly which events each one divides.
 */
export const SPRAY_ROLLOUT_GATES = {
  /**
   * Detection quality proxy: of the walls where the detector proposed holds, how
   * far the saved hold count sits from what it proposed. A wall where the
   * climber kept the suggestions lands near 0; one where they rebuilt the wall
   * by hand lands near 1. Gate: <= 0.15 before widening the flag.
   *
   * A proxy, not an F1: we do not store the detections, so a correction and a
   * deletion followed by an addition are indistinguishable. It moves in the
   * right direction, which is what a rollout gate needs.
   */
  detectionCorrectionRate(detected: number, saved: number): number {
    if (detected <= 0) {
      return 0;
    }
    return Math.abs(saved - detected) / detected;
  },
} as const;
