import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import type { CropTools, Drawing } from '@boardsesh/video-edit';
import {
  cutVideo,
  isVideoEditAvailable,
  isVideoOpeningAvailable,
  isVideoZoomAvailable,
  snapshotView,
  type VideoCutOptions,
  type VideoCutRequest,
  type VideoCutResult,
  type ViewSnapshot,
} from '../../../modules/video-cut/src';

/**
 * Whether this build can burn stickers and a layout into a video. Builds from before that part of the
 * cutter get this code too, so everything that needs it is left out of the editor there.
 */
export const canDrawOnVideo = (): boolean => isVideoEditAvailable();

/**
 * Whether it can also put a picture before the video. A build that draws stickers but doesn't know this
 * gets this code too, so the board can't go before the video there.
 */
export const canOpenVideo = (): boolean => isVideoOpeningAvailable();

/**
 * Whether it can crop, and zoom in while it does. The first builds with the exporter can only crop: there the
 * video moves in its frame and stays as large as it takes to fill it.
 */
export const cropTools = (): CropTools => ({ canCrop: isVideoEditAvailable(), canZoom: isVideoZoomAvailable() });

/** A PNG of one view, this many pixels wide. The caller deletes it. */
export const takePicture = (view: RefObject<ViewInstance | null>, width: number): Promise<ViewSnapshot> =>
  snapshotView(view, { width });

/** The kept part of a clip with everything on it. The caller deletes it. */
export const cutWithDrawing = (
  request: Omit<VideoCutRequest, 'frame' | 'layers' | 'opening'>,
  { frame, layers, opening }: Drawing,
  /** The picture of each sticker, by its id. */
  pictures: Readonly<Record<string, string>>,
  options: VideoCutOptions,
): Promise<VideoCutResult> =>
  cutVideo(
    {
      ...request,
      frame,
      layers: layers.map(({ id, ...layer }) => ({ ...layer, imageUri: pictures[id] })),
      ...(opening && { opening: { imageUri: pictures[opening.id], seconds: opening.seconds } }),
    },
    options,
  );
