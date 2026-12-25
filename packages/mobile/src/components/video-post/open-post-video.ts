import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import type { VideoPostTarget } from './video-post-target';

/** A picked video and where it goes. `video.uri` is the picker's copy in the app's cache. */
export type VideoDraft = {
  target: VideoPostTarget;
  video: PickedVideo;
  bytes: number;
  /** Whose file it still is until it is posted. Without one it is the Post screen's from the start. */
  lender?: { onPosted: () => void };
};

// In memory, because a route's address is written to logs and to analytics, and a file's is nobody's
// business. A draft that is gone after a restart has lost its file as well.
const drafts = new Map<string, VideoDraft>();

/** Opens the Post screen with a picked video. The screen owns the file from here on, unless it is lent. */
export function openPostVideo(draft: VideoDraft): void {
  const id = randomUUID();
  drafts.set(id, draft);
  router.push({ pathname: '/post-video', params: { id } });
}

export const videoDraft = (id: string | undefined): VideoDraft | null =>
  (id === undefined ? undefined : drafts.get(id)) ?? null;

export const dropVideoDraft = (id: string): void => {
  drafts.delete(id);
};
