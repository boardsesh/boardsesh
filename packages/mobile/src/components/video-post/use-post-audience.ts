import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { audienceOf, type Audience } from './audience';
import { useIsHidden } from './use-is-hidden';
import type { VideoPostTarget } from './video-post-target';

/** Who gets to see a video on this climb, and whether the climb is one that is out of the lists. */
export function usePostAudience(target: VideoPostTarget): { isHidden: boolean | null; audience: Audience } {
  const { data: account } = usePrivacySettings();
  const isHidden = useIsHidden(target);
  return { isHidden, audience: audienceOf({ climb: target.climb, isHidden }, account) };
}
