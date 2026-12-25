import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { extractGraphqlMessage } from '../../lib/graphql/extract-error-message';

/**
 * Why a link did not go on a climb. A video that an admin took off is told in the app's own language. For
 * anything else the server's English is what helps, such as the climb that has the video already.
 */
export function useAttachTrouble() {
  const { t } = useTranslation('session');
  const { t: tVideo } = useTranslation('video');
  return useCallback(
    (error: unknown): string => {
      if (hasGraphqlErrorCode(error, 'BETA_LINK_TAKEN_OFF')) {
        return tVideo('linkReport.takenOff');
      }
      if (hasGraphqlErrorCode(error, 'BETA_LINK_NOT_THIS_CLIMB')) {
        return tVideo('linkReport.notThisClimb');
      }
      return extractGraphqlMessage(error) ?? t('mobile.betaVideos.attachError');
    },
    [t, tVideo],
  );
}
