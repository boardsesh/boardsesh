import { useTranslation } from 'react-i18next';
import type { Audience } from './audience';

/** Who can watch, without the climb's name. Says no more than the sentence on the Post screen does. */
export function useShortAudience(): Record<Audience, string> {
  const { t } = useTranslation('video');
  return {
    everyone: t('post.everyone'),
    followers: t('post.followers'),
    'only-you': t('post.onlyYou'),
    owner: t('post.onlyYou'),
    wall: t('sendBatch.whoWall'),
    'like-log': t('sendBatch.whoLog'),
    unknown: t('sendBatch.whoClimbers'),
  };
}
