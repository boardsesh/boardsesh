import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { audienceOf, type Audience, type LogAudience } from './audience';
import type { VideoPostTarget } from './video-post-target';

/** Who gets to see a video on this climb, on a log that this many can see. */
export function usePostAudience(target: Pick<VideoPostTarget, 'climb' | 'isHidden'>, log: LogAudience): Audience {
  const { data: account } = usePrivacySettings();
  return audienceOf(target, account, log);
}
