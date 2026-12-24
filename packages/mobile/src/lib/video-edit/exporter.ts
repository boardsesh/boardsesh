import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import type { Drawing } from '@boardsesh/video-edit';
import * as videoCut from '../../../modules/video-cut/src';
import type { VideoCutOptions, VideoCutRequest, VideoCutResult } from '../../../modules/video-cut/src';

/** The only file that knows which parts of the cutter are newer than others. */
type LayerImage = Omit<Drawing['layers'][number], 'id'> & { imageUri: string };
type Picture = { uri: string; width: number; height: number };
type Editing = {
  isVideoEditAvailable: () => boolean;
  snapshotView: (view: RefObject<ViewInstance | null>, options: { width: number }) => Promise<Picture>;
  cutVideo: (
    request: VideoCutRequest & { frame: Drawing['frame']; layers: readonly LayerImage[] },
    options: VideoCutOptions,
  ) => Promise<VideoCutResult>;
};

// The part that draws came to `modules/video-cut` in a pull request of its own.
const editing = videoCut as unknown as Editing;

/**
 * Whether this build can burn stickers and a layout into a video. It takes a store build, so everything
 * that needs it is left out of the editor until then.
 */
export const canDrawOnVideo = (): boolean => 'isVideoEditAvailable' in videoCut && editing.isVideoEditAvailable();

/** A PNG of one view, this many pixels wide. The caller deletes it. */
export const takePicture = (view: RefObject<ViewInstance | null>, width: number): Promise<Picture> =>
  editing.snapshotView(view, { width });

/** The kept part of a clip with everything on it. The caller deletes it. */
export const cutWithDrawing = (
  request: VideoCutRequest,
  { frame, layers }: Drawing,
  /** The picture of each sticker, by its id. */
  pictures: Readonly<Record<string, string>>,
  options: VideoCutOptions,
): Promise<VideoCutResult> =>
  editing.cutVideo(
    { ...request, frame, layers: layers.map(({ id, ...layer }) => ({ ...layer, imageUri: pictures[id] })) },
    options,
  );
