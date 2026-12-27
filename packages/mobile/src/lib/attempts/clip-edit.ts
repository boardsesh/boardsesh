import { isCropped, mostZoomOf, type VideoLayout, type VideoTrim } from '@boardsesh/video-edit';
import type { Attempt, AttemptEdit } from './types';

/** A trim the way the library keeps it. The middle of it is the picture of the video, here and in the lists. */
export const trimPatch = ({ startMs, endMs }: VideoTrim): AttemptEdit => ({
  startMs,
  endMs,
  coverMs: Math.round((startMs + endMs) / 2),
});

/** A crop the way the library keeps it. Null takes off the one it has. */
export function cropPatch(layout: VideoLayout | null): AttemptEdit {
  if (layout === null) {
    return { crop: undefined };
  }
  const { fit: _fit, ...crop } = layout;
  return { crop };
}

/**
 * The part of a private video that they picked, no closer than it can be cut. Null shows all of it: they never
 * picked one.
 */
export function savedCrop(attempt: Pick<Attempt, 'crop' | 'width' | 'height'>): VideoLayout | null {
  const { crop, width, height } = attempt;
  if (!crop) {
    return null;
  }
  const { focusX, focusY, zoom: wanted = 1 } = crop;
  const zoom = Math.min(wanted, mostZoomOf(attempt));
  const layout: VideoLayout = { fit: 'fill', focusX, focusY, ...(zoom > 1 && { zoom }) };
  return isCropped({ layout }, width / height) ? layout : null;
}
