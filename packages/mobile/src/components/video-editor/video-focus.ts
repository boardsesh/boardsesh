import { placeVideo, type VideoLayout } from '@boardsesh/video-edit';
import type { Size } from '../video-compare/stage-layout';

/** Less than this sticking out is rounding, not a part of the video to look for. */
const ENOUGH_TO_MOVE = 1;
const STEP = 0.1;

/** How far the video sticks out of its frame, in the frame's own points. */
function sticksOut(frame: Size, aspect: number, layout: VideoLayout) {
  'worklet';
  const { width, height } = placeVideo(frame, aspect, layout);
  const across = width - frame.width;
  const down = height - frame.height;
  return { across: across >= ENOUGH_TO_MOVE ? across : 0, down: down >= ENOUGH_TO_MOVE ? down : 0 };
}

const share = (value: number) => {
  'worklet';
  return Math.min(1, Math.max(0, value));
};

/** The layout after a finger dragged the video this far. The video follows the finger up to its own edge. */
export function focusAfter(
  frame: Size,
  aspect: number,
  from: VideoLayout,
  moved: { x: number; y: number },
): VideoLayout {
  'worklet';
  const { across, down } = sticksOut(frame, aspect, from);
  return {
    fit: from.fit,
    focusX: across > 0 ? share(from.focusX - moved.x / across) : from.focusX,
    focusY: down > 0 ? share(from.focusY - moved.y / down) : from.focusY,
  };
}

/** Which way there is more of the video than shows. A clip only ever sticks out one way. */
export function hiddenWay(aspect: number, layout: VideoLayout): 'across' | 'down' | null {
  if (layout.fit === 'fit') {
    return null;
  }
  const { across, down } = sticksOut({ width: 1080, height: 1920 }, aspect, layout);
  if (across > 0) {
    return 'across';
  }
  return down > 0 ? 'down' : null;
}

/** One step towards the start (-1) or the end (1) of what sticks out, for the buttons. */
export function stepFocus(layout: VideoLayout, way: 'across' | 'down', step: -1 | 1): VideoLayout {
  const edge = way === 'across' ? 'focusX' : 'focusY';
  // Tenths, so ten steps end exactly at the edge.
  return { ...layout, [edge]: share(Math.round((layout[edge] + step * STEP) * 100) / 100) };
}
