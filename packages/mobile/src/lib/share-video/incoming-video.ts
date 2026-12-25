import type { ShareIntentFile } from 'expo-share-intent';

/** What another app shared with us, when there is a video in it. */
export type IncomingVideo =
  | {
      kind: 'one';
      /** iPhone: the extension's copy in the app group. Android: the other app's own address for it. */
      path: string;
      /** Null when the other app didn’t say. */
      bytes: number | null;
      mimeType: string;
    }
  /** One climb gets one video. None of these were copied. */
  | { kind: 'several' };

const isVideo = ({ mimeType }: ShareIntentFile) => mimeType?.startsWith('video/') === true;

/** Null for links and text, which go to /share-beta, and for files without a video among them. */
export function incomingVideo(files: readonly ShareIntentFile[] | null | undefined): IncomingVideo | null {
  const video = files?.find(isVideo);
  if (!files || !video) {
    return null;
  }
  return files.length > 1
    ? { kind: 'several' }
    : { kind: 'one', path: video.path, bytes: video.size, mimeType: video.mimeType };
}
