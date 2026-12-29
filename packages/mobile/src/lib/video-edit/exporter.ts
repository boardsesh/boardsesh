import type { Drawing } from '@boardsesh/video-edit';
import {
  cutVideo,
  isVideoEditAvailable,
  isVideoOpeningAvailable,
  type VideoCutOptions,
  type VideoCutRequest,
  type VideoCutResult,
} from '../../../modules/video-cut/src';
import { whileScanRests } from '../attempts/scan-rests';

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

/** Whether it can crop. Only what a video may look like still asks (`shapeProblem`). */
export const cropTools = () => ({ canCrop: isVideoEditAvailable() });

/** The kept part of a clip with everything on it. The caller deletes it. */
export const cutWithDrawing = (
  request: Omit<VideoCutRequest, 'frame' | 'layers' | 'opening'>,
  { frame, layers, opening }: Drawing,
  /** The picture of each sticker, by its id. */
  pictures: Readonly<Record<string, string>>,
  options: VideoCutOptions,
): Promise<VideoCutResult> =>
  whileScanRests(
    () =>
      cutVideo(
        {
          ...request,
          frame,
          layers: layers.map(({ id, ...layer }) => ({ ...layer, imageUri: pictures[id] })),
          ...(opening && { opening: { imageUri: pictures[opening.id], seconds: opening.seconds } }),
        },
        options,
      ),
    options.signal,
  );
