import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';
import { drawingOf, type VideoEdit } from '@boardsesh/video-edit';
import { VideoCutError, type VideoCutResult } from '../../../modules/video-cut/src';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../auth-store';
import { releaseClip } from '../temporary-share-image';
import { COPY_MAX_BYTES } from '../video-post/smaller-copy';
import { cutWithDrawing } from './exporter';
import { takePicture } from './take-picture';

/** No edge of a picture may be longer than this. The exporter makes a smaller one larger again. */
const LONGEST_PICTURE_EDGE = 4096;

/** A sticker that is on the screen with everything in it, and its own size in points of the design frame. */
export type StandingSticker = { view: RefObject<ViewInstance | null>; width: number; height: number };
/** Every sticker of the edit by its id, once all of them are ready. Rejects when one never will be. */
export type WaitForStickers = (signal: AbortSignal) => Promise<Readonly<Record<string, StandingSticker>>>;

export type DrawClipRequest = {
  sourceUri: string;
  edit: VideoEdit;
  /** Width over height of the clip. */
  aspect: number;
  /** The account that posts. Nothing that is made here outlives its sign-out. */
  generation: number;
  waitForStickers: WaitForStickers;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
};

/** Down, never up: the phone works out the height from this, and one pixel more in width can be 20 in height. */
const pictureWidth = (wanted: number, { width, height }: StandingSticker) =>
  Math.max(1, Math.floor(Math.min(Math.round(wanted), LONGEST_PICTURE_EDGE, (LONGEST_PICTURE_EDGE * width) / height)));

/**
 * The copy for Instagram, with the stickers and the layout in it. The caller releases the file. It fails
 * rather than leave something out, and every picture it took on the way is gone again when it is done.
 */
export async function drawClip({
  sourceUri,
  edit,
  aspect,
  generation,
  waitForStickers,
  signal,
  onProgress,
}: DrawClipRequest): Promise<VideoCutResult> {
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  signal.addEventListener('abort', stop);
  const forget = subscribeAuthCredentialGenerationChanges(stop);
  const check = () => {
    if (signal.aborted || stopping.signal.aborted || !isAuthCredentialGenerationCurrent(generation)) {
      throw new VideoCutError('ERR_CANCELLED', 'The video is not wanted any more');
    }
  };
  const pictures: Record<string, string> = {};
  try {
    check();
    const standing = await waitForStickers(stopping.signal);
    check();
    const drawing = drawingOf(edit, aspect, standing);
    // The one before the video fills the frame from side to side.
    const { opening } = drawing;
    const wanted = opening ? [...drawing.layers, { id: opening.id, width: 1 }] : drawing.layers;
    for (const { id, width } of wanted) {
      const picture = await takePicture(standing[id].view, pictureWidth(width * drawing.frame.width, standing[id]));
      pictures[id] = picture.uri;
      check();
    }
    const { startMs, endMs } = edit.trim;
    const copy = await cutWithDrawing(
      {
        sourceUri,
        startSeconds: startMs / 1000,
        endSeconds: endMs / 1000,
        muted: edit.muted,
        maxBytes: COPY_MAX_BYTES,
      },
      drawing,
      pictures,
      { signal: stopping.signal, onProgress },
    );
    try {
      check();
    } catch (error) {
      // It was finished in the same moment.
      if (copy.uri !== sourceUri) {
        releaseClip(copy.uri, generation, false);
      }
      throw error;
    }
    return copy;
  } finally {
    forget();
    signal.removeEventListener('abort', stop);
    Object.values(pictures).forEach((uri) => releaseClip(uri, generation, false));
  }
}
