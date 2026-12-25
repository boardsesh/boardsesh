import { useCallback } from 'react';
import { useNavigationContainerRef } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { OnClimbLaterFailure } from '../lib/climb-later/climb-later-session';
import { isToastInSight } from '../lib/toast-in-sight';
import { useToast } from '../providers/toast-provider';
import { useTell } from './use-tell';

/**
 * Says why a Climb later tap was lost, for the climb named: a toast where one can
 * be seen, and a dialog where it cannot. That is asked when the reason arrives and
 * not at the tap, which can be hours earlier. The same function until the language
 * changes.
 */
export function useClimbLaterLoss(): (climbName: string | undefined) => OnClimbLaterFailure {
  const { t } = useTranslation('common');
  const { showToast } = useToast();
  const tell = useTell();
  const navigationRef = useNavigationContainerRef();
  return useCallback(
    (climbName) => (reason) => {
      const words = reason === 'full' ? t('climbLater.errors.full') : t('climbLater.errors.failed');
      if (navigationRef.isReady() && isToastInSight(navigationRef.getRootState())) {
        showToast(words, 'error');
      } else {
        void tell(words, climbName);
      }
    },
    [t, showToast, tell, navigationRef],
  );
}
