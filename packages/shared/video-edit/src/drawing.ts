import { trimLength } from './edit';
import { asSticker, cardOf, isUntouched, stickersOf, type ShowOverVideo } from './stickers';
import type { VideoEdit, VideoLayout, VideoTrim } from './types';

type Size = { width: number; height: number };

/** The finished copy for Instagram, in pixels. */
export const DRAWN_FRAME: Size = { width: 1080, height: 1920 };
/** Stickers are laid out in a frame of this many points, on every phone and in every size of window. */
export const DESIGN_FRAME: Size = { width: 540, height: 960 };
/** How long a sticker shows at the start or at the end. */
export const SHOWN_MS = 3_000;

/** All of the clip. */
export const ALL_OF_IT: VideoLayout = { fit: 'fit', focusX: 0.5, focusY: 0.5 };
/** Cutting off less than this share of a clip is nothing anyone sees, and thin black bars are. */
const NEARLY = 0.02;
/** No crop goes in further than this. */
export const MOST_ZOOM = 2;
/** This many of the clip's own pixels stay across the frame. Fewer look soft on a phone. */
const LEAST_PIXELS_ACROSS = 540;

/** Whether a clip of this width over height fills the frame by itself. */
export const isLikeFrame = (aspect: number) => Math.abs((aspect * DRAWN_FRAME.height) / DRAWN_FRAME.width - 1) < NEARLY;

/**
 * Whether a video fills a phone held upright, which one on a climb has to. The size is the one it is watched
 * at, after rotation. The encoder has the same rule for the real file (`infra/video/encoder/source.py`).
 */
export const isFullScreenPortrait = ({ width, height }: Size): boolean => isLikeFrame(width / height);

/**
 * A clip in the shape of the frame fills it. Any other shows whole, with room for stickers around it. An
 * untouched clip goes to Instagram as it was picked, so nothing here may cut a part off by itself.
 */
export const defaultLayout = (aspect: number): VideoLayout =>
  isLikeFrame(aspect) ? { ...ALL_OF_IT, fit: 'fill' } : ALL_OF_IT;

/** How a clip of this width over height sits in the frame. */
export const layoutOf = ({ layout }: Pick<VideoEdit, 'layout'>, aspect: number): VideoLayout =>
  layout ?? defaultLayout(aspect);

/**
 * How far a clip zooms in when it is asked for `wanted`: from 1, where it just fills the frame, up to `MOST_ZOOM`,
 * and never so far that too few of its pixels are left. `clip` is in its own pixels, after rotation. `frame` may
 * have any size. The exporter does the same by itself.
 */
export function zoomFor(frame: Size, clip: Size, wanted: number): number {
  'worklet';
  const pixelsAcross = frame.width / Math.max(frame.width / clip.width, frame.height / clip.height);
  return Math.max(1, Math.min(wanted, MOST_ZOOM, pixelsAcross / LEAST_PIXELS_ACROSS));
}

/**
 * Where the clip goes in a frame. The same sum as the exporter's, so what the climber sees is what they get.
 * `zoom` comes from `zoomFor`. It enlarges a clip that fills the frame, and the focus stays where it is in the frame.
 *
 * `test-cases/placement.json` beside this file holds this sum and the exporter's on both phones to the same numbers.
 */
export function placeVideo(frame: Size, aspect: number, { fit, focusX, focusY, zoom = 1 }: VideoLayout) {
  'worklet';
  const across = frame.width;
  const down = frame.height * aspect;
  const width = fit === 'fill' ? Math.max(across, down) * zoom : Math.min(across, down);
  const height = width / aspect;
  return {
    left: (frame.width - width) * (fit === 'fill' ? focusX : 0.5),
    top: (frame.height - height) * (fit === 'fill' ? focusY : 0.5),
    width,
    height,
  };
}

/** When a sticker on the video shows, in milliseconds of the clip as it was picked. */
export function shownDuring(show: ShowOverVideo, { startMs, endMs }: VideoTrim): VideoTrim {
  switch (show) {
    case 'whole':
      return { startMs, endMs };
    case 'start':
      return { startMs, endMs: Math.min(endMs, startMs + SHOWN_MS) };
    case 'end':
      return { startMs: Math.max(startMs, endMs - SHOWN_MS), endMs };
  }
}

/** One sticker the way the exporter takes it, all but its picture. */
export type DrawnSticker = {
  id: string;
  centerX: number;
  centerY: number;
  width: number;
  rotationDegrees: number;
  startSeconds: number;
  endSeconds: number | null;
};
/** What fills the screen before the video starts, and for how long. */
export type DrawnOpening = { id: string; seconds: number };
/** `layers` are timed from where the video starts. The exporter moves them behind the `opening`. */
export type Drawing = { frame: Size & VideoLayout; opening: DrawnOpening | null; layers: DrawnSticker[] };

/** How long the copy for Instagram is: what is kept of the clip, and the board before it. */
export const drawnLength = (edit: Pick<VideoEdit, 'trim' | 'layers'>): number =>
  trimLength(edit) + (cardOf(edit)?.ms ?? 0);

/**
 * The whole edit in the exporter's numbers. `sizes` has every sticker's own size in points of the
 * `DESIGN_FRAME`. Throws when something can't be drawn: a video never goes out with a sticker missing.
 */
export function drawingOf(
  edit: Pick<VideoEdit, 'trim' | 'layers' | 'layout'>,
  aspect: number,
  sizes: Readonly<Record<string, Pick<Size, 'width'>>>,
): Drawing {
  const { trim } = edit;
  const layers = edit.layers.flatMap((layer): DrawnSticker[] => {
    const sticker = asSticker(layer);
    const size = sizes[layer.id];
    if (!sticker || !size || !(size.width > 0)) {
      throw new Error(`There is no picture of the ${layer.kind} sticker`);
    }
    const { place, show } = sticker.content;
    if (show === 'before') {
      return [];
    }
    const shown = shownDuring(show, trim);
    const drawn = {
      id: layer.id,
      centerX: place.x,
      centerY: place.y,
      width: (size.width * place.scale) / DESIGN_FRAME.width,
      rotationDegrees: place.turn,
      // Counted from the start of what is kept.
      startSeconds: (shown.startMs - trim.startMs) / 1000,
      endSeconds: shown.endMs >= trim.endMs ? null : (shown.endMs - trim.startMs) / 1000,
    };
    return [drawn];
  });
  const card = cardOf(edit);
  return {
    frame: { ...DRAWN_FRAME, ...layoutOf(edit, aspect) },
    opening: card && { id: card.id, seconds: card.ms / 1000 },
    layers,
  };
}

const isSameCrop = (one: VideoLayout, other: VideoLayout) =>
  one.focusX === other.focusX && one.focusY === other.focusY && (one.zoom ?? 1) === (other.zoom ?? 1);

/**
 * Puts the clip another way in the frame. The same edit comes back when that is how it was, and one that
 * is back at how the clip started has no layout of its own any more. A clip of another shape than the frame
 * keeps it: without one nobody could tell a picked Fit from a clip that was never cropped.
 */
export function withLayout(edit: VideoEdit, aspect: number, layout: VideoLayout): VideoEdit {
  const isLike = (other: VideoLayout) => layout.fit === other.fit && isSameCrop(layout, other);
  if (isLike(layoutOf(edit, aspect))) {
    return edit;
  }
  const { layout: _before, ...rest } = edit;
  return isLikeFrame(aspect) && isLike(defaultLayout(aspect)) ? rest : { ...rest, layout };
}

/**
 * What Instagram gets on top of the video. A board, or a name and grade, that nobody touched goes along
 * as Instagram's own sticker, which can still be moved there. Anything more is `drawn` into the video, and so
 * is a picked Fit. A crop isn't: that is in the file that Boardsesh gets too, and Instagram gets a copy of it.
 */
export type OnTop = 'nothing' | 'board' | 'nameGrade' | 'drawn';

/**
 * `canHaveOwn` is false for a climb that Instagram gets no sticker of its own for, such as one on a spray
 * wall. Every sticker is drawn then: handed over, it would be missing there.
 */
export function onTopOf(edit: Pick<VideoEdit, 'layers' | 'layout'>, canHaveOwn: boolean): OnTop {
  if (edit.layout?.fit === 'fit') {
    return 'drawn';
  }
  if (edit.layers.length === 0) {
    return 'nothing';
  }
  const [only] = edit.layers.length === 1 ? stickersOf(edit) : [];
  if (only?.kind !== 'board' && only?.kind !== 'nameGrade') {
    return 'drawn';
  }
  return canHaveOwn && isUntouched(only) ? only.kind : 'drawn';
}

/**
 * The edit without anything that is only for Instagram. This is what Boardsesh gets. The crop isn't in it either:
 * the phone makes it before the file goes up (`postFrame`), and nobody crops that file again.
 */
export const cleanEdit = ({ version, trim, muted, coverAtMs }: VideoEdit): VideoEdit => ({
  version,
  trim,
  muted,
  coverAtMs,
  layers: [],
});
