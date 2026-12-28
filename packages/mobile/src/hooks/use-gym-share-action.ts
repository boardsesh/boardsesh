import type { Gym } from '@boardsesh/shared-schema';
import { useTranslation } from 'react-i18next';
import { buildGymPublicUrl } from '../lib/gym-manage-url';
import { isShareableGym } from '../lib/gym-shareable';
import { buildPlaceOgImageUrl } from '../lib/share-prewarm';
import { useShareLinkAction } from './use-share-link-action';

/**
 * Share a gym's public page: the same link, message and share card as the gym
 * page header's share icon (`GymShareButton`), for a row or button. Null for a
 * gym nobody else can open (private, or no slug yet), so the caller hides it.
 */
export function useGymShareAction(gym: Pick<Gym, 'name' | 'slug' | 'isPublic'>): (() => void) | null {
  const { t } = useTranslation('boards');
  const url = buildGymPublicUrl(gym);
  const share = useShareLinkAction({
    url,
    message: t('mobile.gyms.shareText', { name: gym.name }),
    copiedMessage: t('mobile.gyms.linkCopied'),
    errorMessage: t('mobile.gyms.shareFailed'),
    prewarmOgImageUrl: isShareableGym(gym) ? buildPlaceOgImageUrl('gym', gym.slug) : null,
  });
  return url === null ? null : share;
}
