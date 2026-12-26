import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import { reportError } from '../../lib/error-reporting';
import { filmedAt } from '../../lib/share-video/filmed-at';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { MAX_BYTES } from '../../lib/video-post/video-post';
import { shapeProblem } from '../../lib/video-post/video-shape';
import { pickVideos, type PickOptions } from '../video-compare/pick-videos';
import type { PickFailure } from './use-pick-failure';

export type PickResult =
  | { kind: 'picked'; video: PickedVideo; bytes: number; filmedMs: number | null }
  /** The climber went back, or nobody wants the video any more. */
  | { kind: 'nothing' }
  | { kind: 'failed'; why: PickFailure };

const failed = (why: PickFailure): PickResult => ({ kind: 'failed', why });

/** Once through the phone's picker. A file that isn't handed on is deleted, also when it comes too late. */
export async function pickOneVideo(isWanted: () => boolean, onceOver: PickOptions['onceOver']): Promise<PickResult> {
  let left: string | null = null;
  try {
    const [asset] = await pickVideos(1, { isFullScreen: true, isWanted, onceOver });
    if (!asset) {
      return { kind: 'nothing' };
    }
    left = asset.uri;
    if (!isWanted()) {
      return { kind: 'nothing' };
    }
    const video = usableVideo(asset);
    // From the file itself: what the picker says can be about the one in the photo library.
    const bytes = keptVideos.sizeOf(asset.uri);
    if (!video || !bytes) {
      return failed('unreadable');
    }
    // Before the size: trimming it would not help.
    const wrongShape = shapeProblem(video);
    if (wrongShape) {
      return failed(wrongShape);
    }
    // A build that can cut makes a smaller copy of it when it is posted.
    if (bytes > MAX_BYTES && !isVideoCutAvailable()) {
      return failed('too-large');
    }
    const filmedMs = await filmedAt(asset.uri, Date.now());
    if (!isWanted()) {
      return { kind: 'nothing' };
    }
    left = null;
    return { kind: 'picked', video, bytes, filmedMs };
  } catch (error) {
    reportError(error);
    return failed('error');
  } finally {
    if (left !== null) {
      discardVideo(left);
    }
  }
}
