import type { LightSignal } from '@boardsesh/active-holds';
import type { LineUp } from './board-line-up';
import type { LitHoldTarget } from './lit-targets';
import { scanLineUp } from './scan-line-up';
import type { VideoGridFrame } from './video-grid-frame';

type Reading = { target: LitHoldTarget; corners: string; signals: readonly LightSignal[] };
const readings = new WeakMap<VideoGridFrame, Reading>();

// The picker already scanned this exact decoded frame. Let the review screen
// reuse its scores without retaining the frame or reusing a user's edits.
export function frameLights(frame: VideoGridFrame, target: LitHoldTarget, lineUp: LineUp) {
  const corners = JSON.stringify([lineUp.board, lineUp.frame]);
  const previous = readings.get(frame);
  if (previous?.target === target && previous.corners === corners) {
    return previous.signals;
  }
  const signals = scanLineUp(frame, target, lineUp);
  readings.set(frame, { target, corners, signals });
  return signals;
}
