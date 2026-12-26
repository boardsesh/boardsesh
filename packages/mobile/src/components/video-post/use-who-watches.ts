import type { Audience } from './audience';
import { usePostAudience } from './use-post-audience';
import { useIsLogRefused } from './use-is-log-refused';
import { useVideoAudience } from './use-video-audience';
import type { VideoPostTarget } from './video-post-target';

/** `no-log` is a video on a log that the server doesn't have, or not yet, and `refused` on one it doesn't want. */
export type WhoWatches = Audience | 'no-log' | 'refused';

/** Who can watch their video that is up. Null while there is none: then this says nothing about anyone. */
export function useWhoWatches(
  target: Pick<VideoPostTarget, 'climb' | 'isHidden'>,
  videoId: string | null,
  logUuid: string | null,
): WhoWatches {
  const ofVideo = useVideoAudience(videoId);
  const audience = usePostAudience(target, ofVideo === 'no-log' ? 'only_me' : ofVideo);
  const isWithoutLog = ofVideo === 'no-log' && audience === 'only-you';
  const isRefused = useIsLogRefused(target.climb.uuid, logUuid, isWithoutLog);
  const why = isRefused ? 'refused' : 'no-log';
  return isWithoutLog ? why : audience;
}
