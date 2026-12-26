import type { Audience } from './audience';
import { usePostAudience } from './use-post-audience';
import { useVideoAudience } from './use-video-audience';
import type { VideoPostTarget } from './video-post-target';

/** `no-log` is a video on a log that the server doesn't have, or not yet. */
export type WhoWatches = Audience | 'no-log';

/** Who can watch their video that is up. Null while there is none: then this says nothing about anyone. */
export function useWhoWatches(target: Pick<VideoPostTarget, 'climb' | 'isHidden'>, videoId: string | null): WhoWatches {
  const ofVideo = useVideoAudience(videoId);
  const audience = usePostAudience(target, ofVideo === 'no-log' ? 'only_me' : ofVideo);
  return ofVideo === 'no-log' && audience === 'only-you' ? 'no-log' : audience;
}
