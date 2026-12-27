import { DESIGN_FRAME, placeVideo, type VideoLayout } from '@boardsesh/video-edit';
import type { VideoCrop } from '../../lib/video-compare/comparison';
import { fillFrame } from '../video-compare/stage-layout';

// Fingers move a video by what is in the middle of the frame, and the cutter goes by how much of what sticks out
// is on the left and at the top. Both say which rectangle of the video shows.

/** Sticking out less than this is rounding. */
const NOTHING = 0.01;
/** Finer than a pixel of the largest clip. */
const rounded = (share: number) => Math.round(share * 1e5) / 1e5;

/** A saved crop, for the fingers. */
export function toCrop(aspect: number, layout: VideoLayout): VideoCrop {
  const { left, top, width, height } = placeVideo(DESIGN_FRAME, aspect, { ...layout, fit: 'fill' });
  return {
    x: (DESIGN_FRAME.width / 2 - left) / width,
    y: (DESIGN_FRAME.height / 2 - top) / height,
    zoom: layout.zoom ?? 1,
  };
}

/** What the fingers did, the way the edit keeps it. */
export function toLayout(aspect: number, crop: VideoCrop): VideoLayout {
  const { left, top, width, height } = fillFrame(DESIGN_FRAME, aspect, crop);
  const focus = (start: number, sticksOut: number) =>
    sticksOut > NOTHING ? Math.min(1, Math.max(0, rounded(-start / sticksOut))) : 0.5;
  return {
    fit: 'fill',
    focusX: focus(left, width - DESIGN_FRAME.width),
    focusY: focus(top, height - DESIGN_FRAME.height),
    ...(crop.zoom > 1 && { zoom: crop.zoom }),
  };
}
