import type { EditControl, VideoTrim } from '@boardsesh/video-edit';

export type StripTool = 'trim' | 'cover';
/** What a finger on the strip has hold of. `playhead` only looks around: it changes nothing. */
export type StripGrab = EditControl | 'playhead';

/** A thumb this close to a handle means the handle. */
const HANDLE_REACH = 32;

/**
 * What a finger that lands at `x` moves. The strip decides instead of the handles, because two handles
 * a second apart in a long video are drawn on top of each other: then the nearest side wins.
 */
export function grabAt(x: number, width: number, clipMs: number, trim: VideoTrim, tool: StripTool): StripGrab {
  if (tool === 'cover') {
    return 'cover';
  }
  const fromStart = Math.abs(x - (trim.startMs / clipMs) * width);
  const fromEnd = Math.abs(x - (trim.endMs / clipMs) * width);
  if (Math.min(fromStart, fromEnd) > HANDLE_REACH) {
    return 'playhead';
  }
  return fromStart < fromEnd ? 'start' : 'end';
}
