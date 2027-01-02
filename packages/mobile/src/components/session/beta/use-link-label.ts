import { useTranslation } from 'react-i18next';
import type { SessionLinkItem } from '../../../lib/climb-videos/session-page-videos';

/** What a screen reader says for a still on Instagram or TikTok: who of the crew added it, or whose account it is on. */
export function useLinkLabel(): (
  item: Pick<SessionLinkItem, 'link' | 'tick'>,
  addedBy: string | null | undefined,
) => string {
  const { t } = useTranslation('session');
  return ({ link, tick }, addedBy) => {
    const username = link.foreign_username?.trim();
    const say = () => {
      if (addedBy) {
        return t('mobile.betaVideos.cardLabelByUploader', { name: addedBy });
      }
      return username ? t('mobile.betaVideos.cardLabelWithUser', { username }) : t('mobile.betaVideos.cardLabel');
    };
    return [say(), tick.climbName].filter(Boolean).join(', ');
  };
}
