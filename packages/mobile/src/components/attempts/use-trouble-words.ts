import { useTranslation } from 'react-i18next';
import type { Trouble } from '../../lib/attempts/cant-play';

/** Why it can't play, and what the one button about it says. */
export function useTroubleWords(trouble: Trouble | null): { message: string; action: string | null } {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  switch (trouble) {
    case 'ask':
      return { message: t('linked.ask'), action: t('linked.continue') };
    case 'settings':
      return { message: t('linked.photosOff'), action: t('linked.openSettings') };
    case 'blocked':
      return { message: t('linked.photosBlocked'), action: null };
    case 'choose':
      return { message: t('linked.needsAccess'), action: t('linked.giveAccess') };
    case 'find':
      return { message: t('linked.find'), action: t('linked.findOne') };
    case 'gone':
      return { message: t('linked.gone'), action: t('linked.pickAgain') };
    case 'cloud':
      return { message: t('linked.inCloud'), action: t('linked.fetch') };
    case 'offline':
      return { message: t('linked.offline'), action: common('actions.retry') };
    case 'full':
      return { message: t('linked.full'), action: common('actions.retry') };
    default:
      return { message: t('linked.broken'), action: common('actions.retry') };
  }
}
