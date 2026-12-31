import { useTranslation } from 'react-i18next';
import type { Audience } from './audience';

/** Keep restricted logs and restricted climbs distinct when describing a public post. */
export function useShortAudience(): Record<Audience, string> {
  const { t } = useTranslation('video');
  return {
    everyone: t('post.everyone'),
    followers: t('post.followers'),
    'only-you': t('post.privateLog'),
    owner: t('post.onlyYou'),
    wall: t('sendBatch.whoWall'),
    'like-log': t('sendBatch.whoLog'),
    unknown: t('sendBatch.whoClimbers'),
  };
}
