import type { CompareMode, VideoCrop } from '../../lib/video-compare/comparison';

export type Size = { width: number; height: number };
export type Rect = Size & { left: number; top: number };

export const STAGE_GAP = 3;
export const MAX_ZOOM = 4;

/** Width over height, or an upright phone video's when the size is unknown. */
export const aspectOf = ({ width, height }: Size) => (width > 0 && height > 0 ? width / height : 9 / 16);

/** The largest a video fits inside a frame, centred. */
export function fitInside(frame: Size, aspect: number): Rect {
  'worklet';
  const width = Math.min(frame.width, frame.height * aspect);
  const height = width / aspect;
  return { left: (frame.width - width) / 2, top: (frame.height - height) / 2, width, height };
}

/** A video filling a frame around a focus point, without ever showing past its own edge. */
export function fillFrame(frame: Size, aspect: number, crop: VideoCrop): Rect {
  'worklet';
  const width = Math.max(frame.width, frame.height * aspect) * crop.zoom;
  const height = width / aspect;
  return {
    left: Math.min(0, Math.max(frame.width - width, frame.width / 2 - crop.x * width)),
    top: Math.min(0, Math.max(frame.height - height, frame.height / 2 - crop.y * height)),
    width,
    height,
  };
}

/** The crop that puts the video where a drag or pinch left it. A post zooms in less far than Compare. */
export function cropAfter(
  frame: Size,
  aspect: number,
  from: VideoCrop,
  moved: { x: number; y: number },
  pinch: number,
  mostZoom = MAX_ZOOM,
) {
  'worklet';
  const start = fillFrame(frame, aspect, from);
  const zoom = Math.min(mostZoom, Math.max(1, from.zoom * pinch));
  const grown = zoom / from.zoom;
  // What was in the middle stays in the middle while the video grows, then follows the finger.
  const target = {
    x: (frame.width / 2 - start.left) / start.width - moved.x / (start.width * grown),
    y: (frame.height / 2 - start.top) / start.height - moved.y / (start.height * grown),
    zoom,
  };
  const shown = fillFrame(frame, aspect, target);
  return {
    x: (frame.width / 2 - shown.left) / shown.width,
    y: (frame.height / 2 - shown.top) / shown.height,
    zoom,
  };
}

/** Both filmed sideways, so Split puts one above the other. */
export const isStacked = ({ a, b }: { a: number; b: number }) => a > 1 && b > 1;

/**
 * Where each video's frame sits on the stage. Split puts them side by side, or
 * one above the other when both were filmed sideways. Ghost gives both the same
 * frame, shaped like video `b`.
 */
export function stageFrames(
  stage: Size,
  mode: CompareMode,
  aspects: { a: number; b: number },
  gap = STAGE_GAP,
): { a: Rect; b: Rect } {
  if (mode === 'ghost') {
    const shared = fitInside(stage, aspects.b);
    return { a: shared, b: shared };
  }
  if (isStacked(aspects)) {
    const height = (stage.height - gap) / 2;
    return {
      a: { left: 0, top: 0, width: stage.width, height },
      b: { left: 0, top: height + gap, width: stage.width, height },
    };
  }
  const width = (stage.width - gap) / 2;
  return {
    a: { left: 0, top: 0, width, height: stage.height },
    b: { left: width + gap, top: 0, width, height: stage.height },
  };
}
