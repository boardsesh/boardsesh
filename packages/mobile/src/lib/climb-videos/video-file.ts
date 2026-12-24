import { File } from 'expo-file-system';
import { releaseDownloadTaskAfterNativeCompletion, retainDownloadTask } from '../../offline/download-task-retention';
import { isAuthCredentialGenerationCurrent } from '../auth-store';
import { measureFreeCacheSpaceBytes } from '../cache-dir-io';
import { reserveClip } from '../temporary-share-image';
import { climbVideoPlayback } from '../video-post/climb-video-requests';
import { isVideoGone } from './is-video-gone';

/** Room for one video and for the rest of the phone. We only know how big it is once it comes in. */
const ROOM_FOR_ONE = 100 * 1024 * 1024;

export type VideoFileProblem = 'gone' | 'phone-full' | 'failed';

export class VideoFileError extends Error {
  constructor(
    readonly problem: VideoFileProblem,
    cause?: unknown,
  ) {
    super(`The video could not be fetched: ${problem}`, { cause });
    this.name = 'VideoFileError';
  }
}

export type VideoFile = {
  uri: string;
  bytes: number;
  /** Call it once nothing reads the file any more. `handedOver`: another app may still be reading it. */
  release: (handedOver: boolean) => void;
};

const isPhoneFull = () => (measureFreeCacheSpaceBytes() ?? Infinity) < ROOM_FOR_ONE;

/**
 * Downloads the MP4 of a video posted here into the app's cache: to compare it, to save it, or for
 * Instagram. Rejects with a `VideoFileError`, also when `signal` stopped it or somebody else signed in.
 */
export async function fetchVideoFile(id: string, generation: number, signal: AbortSignal): Promise<VideoFile> {
  const goesOn = () => !signal.aborted && isAuthCredentialGenerationCurrent(generation);
  if (isPhoneFull()) {
    throw new VideoFileError('phone-full');
  }
  let release: VideoFile['release'] | null = null;
  try {
    const { mp4Url } = await climbVideoPlayback(id);
    if (!goesOn()) {
      throw new Error('Nobody waits for it any more');
    }
    const clip = reserveClip('.mp4', generation);
    release = clip.release;
    const task = File.createDownloadTask(mp4Url, clip.file, { sessionType: 'foreground', signal });
    retainDownloadTask(task);
    try {
      await task.downloadAsync();
    } finally {
      releaseDownloadTaskAfterNativeCompletion(task);
    }
    const bytes = clip.file.size;
    if (!goesOn() || !clip.file.exists || !bytes) {
      throw new Error('The download ended without a file');
    }
    return { uri: clip.file.uri, bytes, release };
  } catch (error) {
    release?.(false);
    if (isVideoGone(error)) {
      throw new VideoFileError('gone', error);
    }
    throw new VideoFileError(isPhoneFull() ? 'phone-full' : 'failed', error);
  }
}
