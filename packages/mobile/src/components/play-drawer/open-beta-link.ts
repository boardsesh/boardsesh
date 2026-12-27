import { SHARED_EVENTS } from '@boardsesh/analytics';
import { isBetaVideoUrl, type BetaLink } from '@boardsesh/shared-schema';
import * as Haptics from 'expo-haptics';
import { track } from '../../lib/analytics';
import { openValidatedUrl } from '../../lib/open-external-link';
import { detectPlatform } from './BetaVideoCardView';

/** Opens a video on Instagram or TikTok over there. False when it didn't open, which the caller has to say. */
export function openBetaLink({ link, climb_uuid: climbUuid }: Pick<BetaLink, 'link' | 'climb_uuid'>): Promise<boolean> {
  void Haptics.selectionAsync();
  track(SHARED_EVENTS.BetaVideoLinkClicked, { climbUuid, platform: detectPlatform(link)?.name ?? null });
  return openValidatedUrl(link, isBetaVideoUrl);
}
