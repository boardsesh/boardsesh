import { isSolvableAnchorQuad, quadDoubleArea, type Homography, type Quad, type ReferenceSize } from './homography';
import type { CanonicalSprayHold } from './hold-projection';
import { migrateHoldLedLinksToTnuts } from './hold-led-mapping';
import { migrateTnutLayoutColumns, readTnutLayout, type TnutLayout } from './tnut-layout';

/** A transferred layout that must be checked against the new photo before lighting. */
export const SPRAY_LED_RESET_REVIEW_KEY = 'reset-review';

type LedCalibration = {
  frame: ReferenceSize;
  homography: Homography;
  anchors: unknown;
};

export function sprayLedCalibrationKey(frame: ReferenceSize, homography: Homography): string {
  return JSON.stringify([frame.width, frame.height, homography]);
}

function isCalibrated(calibration: LedCalibration): calibration is LedCalibration & { anchors: Quad } {
  const { frame, homography, anchors } = calibration;
  return (
    Number.isFinite(frame.width) &&
    Number.isFinite(frame.height) &&
    frame.width > 0 &&
    frame.height > 0 &&
    homography.length === 9 &&
    homography.every(Number.isFinite) &&
    isSolvableAnchorQuad(anchors)
  );
}

/**
 * A reset creates new hold IDs, not new physical LEDs. Both calibrated photos
 * describe the same wall in normalized coordinates. Otherwise keep the complete
 * physical layout but require a new alignment before it can light climbs.
 */
export function carryResetLedLayout(
  stored: Record<string, unknown> | null,
  source: LedCalibration,
  target: LedCalibration,
  sourceHolds: readonly CanonicalSprayHold[],
): Record<string, unknown> | null {
  const layout = readTnutLayout(stored);
  if (!stored || !layout) {
    return null;
  }

  const matchesSource = layout.photoKey === sprayLedCalibrationKey(source.frame, source.homography);
  const migrated = matchesSource ? migrateHoldLedLinksToTnuts(layout, source.frame, sourceHolds) : layout;
  // Both anchor orders are solvable. Changing winding mirrors the wall, so
  // those frames need the same alignment review as an uncalibrated photo.
  const aligned =
    matchesSource &&
    isCalibrated(source) &&
    isCalibrated(target) &&
    Math.sign(quadDoubleArea(source.anchors)) === Math.sign(quadDoubleArea(target.anchors));
  return {
    ...stored,
    photoKey: aligned ? sprayLedCalibrationKey(target.frame, target.homography) : SPRAY_LED_RESET_REVIEW_KEY,
    // Any remaining legacy override refers to a hold on the archived wall.
    // The durable nut roles, including safely migrated legacy roles, survive.
    holdLeds: [],
    holdAboveLeds: [],
    tnutLeds: migrated.tnutLeds ?? [],
  };
}

/** The review key is accepted only by the editor, never by route lighting. */
export function sprayLedLayoutForPhoto(saved: TnutLayout | null | undefined, photoKey: string): TnutLayout | null {
  if (!saved || (saved.photoKey !== photoKey && saved.photoKey !== SPRAY_LED_RESET_REVIEW_KEY)) {
    return null;
  }
  return migrateTnutLayoutColumns({ ...saved, photoKey });
}
