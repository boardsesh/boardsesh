import { File } from 'expo-file-system';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import type { DecodedPng } from 'fast-png';
import { Platform } from 'react-native';
import { openForStill } from '../climb-videos/video-still';

const LONGEST_SIDE = 1280;

export type VideoGridFrame = {
  /** The caller owns this reference. Call still.release() once the preview is off screen. */
  still: VideoThumbnail;
  width: number;
  height: number;
  /** Upright, row-major RGBA pixels in the exact same coordinates as the preview. */
  data: Uint8ClampedArray;
};

// An Android library opening can still be a content URI. Match the on-device
// providers in video-intake's VideoPlace.kt, excluding cloud picker links.
function localVideo(uri: string): boolean {
  if (uri.startsWith('file:///')) {
    return true;
  }
  if (Platform.OS !== 'android') {
    return false;
  }
  return (
    /^content:\/\/media\/[^/]+\/video\/media\/\d+$/.test(uri) ||
    /^content:\/\/media\/(?:picker|picker_get_content)\/\d+\/com\.android\.providers\.media\.photopicker\/media\/\d+$/.test(
      uri,
    ) ||
    /^content:\/\/com\.android\.(?:providers\.(?:media|downloads)|externalstorage)\.documents\//.test(uri)
  );
}

// Use the actual thumbnail for both preview and analysis. A second video seek
// could land on a different frame, and JPEG can smear a single dim LED.
async function readPng(still: VideoThumbnail): Promise<Uint8Array> {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const context = ImageManipulator.manipulate(still);
  try {
    const image = await context.renderAsync();
    try {
      const saved = await image.saveAsync({ format: SaveFormat.PNG });
      const file = new File(saved.uri);
      try {
        return await file.bytes();
      } finally {
        file.delete();
      }
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

function rgba({ data, channels, depth, width, height }: DecodedPng): Uint8ClampedArray {
  if ((channels !== 3 && channels !== 4) || (depth !== 8 && depth !== 16)) {
    throw new Error('Expected an RGB or RGBA picture.');
  }
  if (channels === 4 && depth === 8) {
    // Share the decoder's buffer instead of allocating another full frame.
    return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  const shift = depth - 8;
  for (let src = 0, dst = 0; src < data.length; src += channels, dst += 4) {
    pixels[dst] = data[src] >>> shift;
    pixels[dst + 1] = data[src + 1] >>> shift;
    pixels[dst + 2] = data[src + 2] >>> shift;
    pixels[dst + 3] = channels === 4 ? data[src + 3] >>> shift : 255;
  }
  return pixels;
}

async function decodeFrame(player: VideoPlayer, atSeconds: number, size: number): Promise<VideoGridFrame> {
  let still: VideoThumbnail | undefined;
  try {
    [still] = await player.generateThumbnailsAsync([atSeconds], { maxWidth: size, maxHeight: size });
    if (!still || !still.width || !still.height || Math.max(still.width, still.height) > size) {
      throw new Error('Missing or oversized video frame.');
    }
    const { decode } = await import('fast-png');
    const png = decode(await readPng(still));
    if (png.width !== still.width || png.height !== still.height) {
      throw new Error('The preview and its pixels do not line up.');
    }
    return { still, width: png.width, height: png.height, data: rgba(png) };
  } catch {
    still?.release();
    // A native error can contain the climber's private file name.
    throw new Error('Could not read the video frame.');
  }
}

export type ReadFrame = (atSeconds: number, preview?: boolean) => Promise<VideoGridFrame>;
type ReadFrames<Result> = (end: number, read: ReadFrame) => Promise<Result>;
export type InspectTitle = (still: VideoThumbnail) => Promise<void>;

// A sharp board can occur well after an opening title. Share the player's
// local lease, but never replace the winning grid or wait for OCR to finish.
async function openingTitle(player: VideoPlayer, atSeconds: number, inspect: InspectTitle, signal: AbortSignal) {
  if (signal.aborted) {
    return;
  }
  const [still] = await player.generateThumbnailsAsync([atSeconds], {
    maxWidth: LONGEST_SIDE,
    maxHeight: LONGEST_SIDE,
  });
  if (!still) {
    return;
  }
  if (signal.aborted || !still.width || !still.height || Math.max(still.width, still.height) > LONGEST_SIDE) {
    still.release();
    return;
  }
  void Promise.resolve()
    .then(() => (signal.aborted ? undefined : inspect(still)))
    .finally(() => still.release())
    .catch(() => undefined);
}

/** Share one local player for the entire search. The caller releases each successfully decoded frame. */
export async function readGridVideo<Result>(
  uri: string,
  use: ReadFrames<Result>,
  title?: { atSeconds: number; inspect: InspectTitle; signal: AbortSignal },
) {
  if (!localVideo(uri)) {
    throw new Error('Expected a local video.');
  }
  try {
    return await openForStill(uri, async (player) => {
      // Photos metadata and the actual movie length can differ.
      const seconds = player.duration;
      if (!Number.isFinite(seconds) || seconds <= 0) {
        throw new Error('Video has no duration.');
      }
      // At exactly the duration the player may already be past the last frame.
      const end = Math.max(0, seconds - 1 / 30);
      if (title) {
        await openingTitle(player, Math.min(end, title.atSeconds), title.inspect, title.signal).catch(() => undefined);
      }
      return use(end, (at, preview) => decodeFrame(player, Math.min(at, end), preview ? 192 : LONGEST_SIDE));
    });
  } catch {
    throw new Error('Could not read the video frame.');
  }
}

/** Keep a local library opening alive until this resolves. */
export async function videoGridFrame(uri: string, atSeconds: number): Promise<VideoGridFrame> {
  if (!Number.isFinite(atSeconds) || atSeconds < 0) {
    throw new Error('Expected a valid playback time.');
  }
  return readGridVideo(uri, (_end, read) => read(atSeconds));
}
