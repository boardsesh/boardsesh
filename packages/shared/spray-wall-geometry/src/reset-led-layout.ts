import { isSolvableAnchorQuad, mapPoint, quadDoubleArea, type Homography, type ReferenceSize } from './homography';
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

function isCalibrated(calibration: LedCalibration): boolean {
  const { frame, homography, anchors } = calibration;
  if (
    !Number.isFinite(frame.width) ||
    !Number.isFinite(frame.height) ||
    frame.width <= 0 ||
    frame.height <= 0 ||
    homography.length !== 9 ||
    !homography.every(Number.isFinite) ||
    !isSolvableAnchorQuad(anchors)
  ) {
    return false;
  }
  // A cyclic shift still winds clockwise. The vectors between opposite
  // edge midpoints must point mostly right and down on an upright photo.
  const [tl, tr, br, bl] = anchors;
  const rightX = tr[0] + br[0] - tl[0] - bl[0];
  const rightY = tr[1] + br[1] - tl[1] - bl[1];
  const downX = bl[0] + br[0] - tl[0] - tr[0];
  const downY = bl[1] + br[1] - tl[1] - tr[1];
  if (quadDoubleArea(anchors) <= 0 || rightX <= Math.abs(rightY) || downY <= Math.abs(downX)) {
    return false;
  }
  // A failed solve can leave a finite identity matrix. Accept it only if
  // the anchors really do cover the canonical frame.
  return anchors.every(([x, y], index) => {
    const [column, row] = mapPoint(homography, x, y);
    const expectedX = index === 1 || index === 2 ? frame.width : 0;
    const expectedY = index >= 2 ? frame.height : 0;
    return Math.abs(column - expectedX) < 0.001 && Math.abs(row - expectedY) < 0.001;
  });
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
  const aligned = matchesSource && isCalibrated(source) && isCalibrated(target);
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
