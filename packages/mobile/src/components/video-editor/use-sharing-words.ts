import { useTranslation } from 'react-i18next';
import type { ReelShare } from '../video-post/use-reel-share';

/** Why a video can't go to Instagram from here, and what went wrong when it was on its way. */
export function useSharingWords({ obstacle, failure }: Pick<ReelShare, 'obstacle' | 'failure'>) {
  const { t } = useTranslation('video');
  const problem =
    obstacle &&
    {
      checking: null,
      'no-instagram': t('sent.noInstagram'),
      'old-app': t('sent.oldApp'),
      'too-short': t('sent.tooShort'),
      'too-long': t('sent.tooLong'),
      'too-long-with-board': t('post.tooLongWithBoard'),
    }[obstacle];
  const wrong =
    failure &&
    {
      changed: t('reel.checkAgain'),
      clip: t('sent.clipFailed'),
      drawing: t('sent.drawFailed'),
      'phone-full': t('sent.reason.phoneFull'),
      instagram: t('reel.unopened'),
    }[failure];
  return { problem, wrong };
}
