import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';

export type ImageCompressionOptions = {
  /** Longest side, in pixels, the result is allowed to keep. */
  maxDimension: number;
  /** JPEG quality, 0–1. Ignored for PNG, which is lossless. */
  quality: number;
  /**
   * The saved file's format. JPEG (the default) for photos; PNG when the
   * picture's transparency must survive, such as a gym logo.
   */
  format?: 'jpeg' | 'png';
};

/**
 * Resize (if needed) and re-encode a picked image to a small JPEG (or PNG when
 * asked), returning the local file URI. Resizing a single dimension preserves the aspect ratio; we
 * constrain whichever side is longer. A 0 dimension (the picker couldn't report
 * size) decodes the picture first to learn its real size, then resizes it if it
 * is over the cap.
 */
export async function compressPickedImage(
  uri: string,
  width: number,
  height: number,
  options: ImageCompressionOptions,
): Promise<string> {
  const compressed = await compressPickedImageWithSize(uri, width, height, options);
  return compressed.uri;
}

/** A saved image and the pixel size the native render actually produced. */
export type CompressedImage = { uri: string; width: number; height: number };

/**
 * `compressPickedImage`, answering with the rendered image's real pixel size as
 * well as its URI.
 *
 * The size comes from the rendered `ImageRef`, after the loader has baked in
 * the EXIF orientation, so it is the size of the picture as it is seen — which
 * the picker's own `width`/`height` are not always (Android can report the
 * sensor's). Zero when the platform could not say.
 */
export async function compressPickedImageWithSize(
  uri: string,
  width: number,
  height: number,
  options: ImageCompressionOptions,
): Promise<CompressedImage> {
  // The long side does not depend on orientation, so the picker's numbers are
  // enough to know WHETHER to resize. On Android they are not enough to know
  // which side to resize: some Android pickers report a portrait photo with the sensor's
  // landscape numbers, and the resize runs on the already-upright bitmap. Sized
  // by the picker, an 8064x6048 report of a portrait photo would come out
  // 5712x7616, 43.5 MP, past the pixel cap the caller asked for.
  const pickerKnowsSize = width > 0 && height > 0;
  const longestSide = Math.max(width, height);
  if (pickerKnowsSize && longestSide <= options.maxDimension) {
    return renderAndSave(ImageManipulator.manipulate(uri), options);
  }
  // iOS reports the upright size, so one pass sized by the picker is right
  // there. It must stay one pass: every iOS `manipulate` redraws its source
  // through `ImageFixOrientationTransformer`, so a second pass over an upright
  // 48 MP bitmap would hold another ~195 MB.
  if (pickerKnowsSize && Platform.OS !== 'android') {
    const context = ImageManipulator.manipulate(uri);
    context.resize(width >= height ? { width: options.maxDimension } : { height: options.maxDimension });
    return renderAndSave(context, options);
  }
  // Android, or a picker that gave no size: decode it upright first and pick
  // the side from what was decoded. `manipulate` over a bitmap ref wraps it
  // without a copy on Android, and the full bitmap is decoded either way; this
  // only keeps it one step longer.
  const upright = await ImageManipulator.manipulate(uri).renderAsync();
  // An unknown decoded size falls back to the picker's, as before.
  const uprightWidth = upright.width || width;
  const uprightHeight = upright.height || height;
  if (Math.max(uprightWidth, uprightHeight) <= options.maxDimension) {
    // Inside the cap after all: save this decode as it is, with no second pass.
    return saveRendered(upright, options);
  }
  try {
    const context = ImageManipulator.manipulate(upright);
    context.resize(uprightWidth >= uprightHeight ? { width: options.maxDimension } : { height: options.maxDimension });
    return await renderAndSave(context, options);
  } finally {
    upright.release();
  }
}

/** Render a manipulator context and save it in the asked format, with the rendered size. */
async function renderAndSave(
  context: ReturnType<typeof ImageManipulator.manipulate>,
  options: ImageCompressionOptions,
): Promise<CompressedImage> {
  return saveRendered(await context.renderAsync(), options);
}

/** Save a rendered image in the asked format, with its size, then release it. */
async function saveRendered(image: ImageRef, options: ImageCompressionOptions): Promise<CompressedImage> {
  try {
    const format = options.format === 'png' ? SaveFormat.PNG : SaveFormat.JPEG;
    const result = await image.saveAsync({ compress: options.quality, format });
    return { uri: result.uri, width: image.width || 0, height: image.height || 0 };
  } finally {
    // Release the native bitmap the rendered ref holds; the saved file URI is a
    // path on disk and stays valid after the ref is gone.
    image.release();
  }
}
