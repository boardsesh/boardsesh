import { DRAWN_FRAME, isLikeFrame, layoutOf, MOST_ZOOM, zoomFor } from './drawing';
import { isSameEdit } from './history';
import type { VideoEdit, VideoLayout } from './types';

// The part of a clip that Boardsesh shows. It always fills a phone held upright, whatever Instagram gets.

type Size = { width: number; height: number };
type Laid = Pick<VideoEdit, 'layout'>;
/** What the cutter in this build of the app can do. */
export type CropTools = { canCrop: boolean; canZoom: boolean };

const isUpright = ({ width, height }: Size) => isLikeFrame(width / height);
const zoomOf = ({ layout }: Laid) => layout?.zoom ?? 1;

/** How far this clip can be zoomed in here. `clip` is in its own pixels, after rotation. */
export const mostZoomOf = (clip: Size, { canZoom }: Pick<CropTools, 'canZoom'>): number =>
  canZoom ? zoomFor(DRAWN_FRAME, clip, MOST_ZOOM) : 1;

/** Whether there is anything to choose: part of the clip doesn't fit in the frame, or it can be zoomed. */
export const canCrop = (clip: Size, tools: CropTools): boolean =>
  tools.canCrop && (!isUpright(clip) || mostZoomOf(clip, tools) > 1);

/** The part that Boardsesh shows. On Instagram the same part fills the frame, unless they picked Fit there. */
export const cropOf = (edit: Laid, aspect: number): VideoLayout => ({ ...layoutOf(edit, aspect), fit: 'fill' });

/** Whether Boardsesh shows less than the whole clip, so the phone has to crop it. The server never does. */
export const isCropped = (edit: Laid, aspect: number): boolean => !isLikeFrame(aspect) || zoomOf(edit) > 1;

/** The frame to cut a post to, or null for a clip that goes up in its own shape. */
export function postFrame(edit: Laid, { width, height }: Size): (Size & VideoLayout) | null {
  const aspect = width / height;
  return isCropped(edit, aspect) ? { ...DRAWN_FRAME, ...cropOf(edit, aspect) } : null;
}

/**
 * The edit as it opens on this phone. A clip of another shape fills the frame from the start, because that is how
 * it is posted. A zoom goes no further than the cutter here can: anything else would show a part nobody gets.
 */
export function withCropFor(edit: VideoEdit, clip: Size, tools: CropTools): VideoEdit {
  const mustFill = tools.canCrop && !isUpright(clip) && edit.layout === undefined;
  const { zoom = 1, ...layout }: VideoLayout = mustFill
    ? { fit: 'fill', focusX: 0.5, focusY: 0.5 }
    : layoutOf(edit, clip.width / clip.height);
  const allowed = Math.min(zoom, mostZoomOf(clip, tools));
  if (!mustFill && allowed === zoom) {
    return edit;
  }
  return { ...edit, layout: allowed > 1 ? { ...layout, zoom: allowed } : layout };
}

/** Whether both would post the same video. Stickers and a Fit are only for Instagram, and don't count. */
export function isSamePost(one: VideoEdit, other: VideoEdit, aspect: number): boolean {
  const posted = (edit: VideoEdit): VideoEdit => ({ ...edit, layers: [], layout: cropOf(edit, aspect) });
  return isSameEdit(posted(one), posted(other));
}
