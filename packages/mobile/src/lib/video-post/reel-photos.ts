import type { VideoEdit } from '@boardsesh/video-edit';
import { VideoCutError } from '../../../modules/video-cut/src';
import { saveVideo } from '../../../modules/video-cut/src/pair';
import { isAuthCredentialGenerationCurrent } from '../auth-store';
import { keptVideos } from './kept-videos';
import { withVerifiedReel } from './verified-reel';

export type OpenedReel = {
  generation: number;
  sourceUri: string;
  sourceBytes: number | null;
  edit: VideoEdit;
  uri: string;
  bytes: number | null;
};

type SaveResult = 'saved' | 'denied' | 'failed' | 'phone-full' | 'changed' | 'missing';

export type ReelPhotos = {
  state: 'ready' | 'saving' | SaveResult;
  save: () => void;
};

function matchesSize(uri: string, bytes: number | null): boolean {
  return bytes !== null && bytes > 0 && keptVideos.sizeOf(uri) === bytes;
}

/** Only a separate export with an intact source can be made again in this editor. */
export function reelFileStatus(reel: OpenedReel): 'ready' | 'missing' | 'changed' {
  if (matchesSize(reel.uri, reel.bytes)) {
    return 'ready';
  }
  return reel.uri !== reel.sourceUri && matchesSize(reel.sourceUri, reel.sourceBytes) ? 'missing' : 'changed';
}

/** Save only the file that opened Instagram. Never substitute the original or export a different edit. */
export async function saveOpenedReel(
  reel: OpenedReel,
  signal: AbortSignal,
  verifySource: (() => Promise<void>) | undefined,
  onWriting: () => void,
): Promise<SaveResult> {
  try {
    const outcome = await withVerifiedReel<SaveResult>(signal, verifySource, async () => {
      if (!isAuthCredentialGenerationCurrent(reel.generation)) {
        return 'failed';
      }
      const status = reelFileStatus(reel);
      if (status !== 'ready') {
        return status;
      }
      onWriting();
      try {
        return await saveVideo(reel.uri);
      } catch (error) {
        return error instanceof VideoCutError && error.code === 'ERR_NO_SPACE' ? 'phone-full' : 'failed';
      }
    });
    return outcome ?? 'failed';
  } catch {
    return 'changed';
  }
}
