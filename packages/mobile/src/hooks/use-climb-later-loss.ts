import { useCallback } from 'react';
import { useNavigationContainerRef } from 'expo-router';
import type { OnClimbLaterFailure } from '../lib/climb-later/climb-later-session';
import { isToastInSight } from '../lib/toast-in-sight';
import { useToast } from '../providers/toast-provider';
import { resolveClimbLaterLoss, useClimbLaterLossWords, type LostClimbLaterTap } from './use-climb-later-loss-words';
import { useTell } from './use-tell';

/**
 * Says why a Climb later tap was lost, for the climb named: a toast where one can
 * be seen, and a dialog where it cannot. That is asked when the reason arrives and
 * not at the tap, which can be hours earlier. The same function until the language
 * changes.
 */
export function useClimbLaterLoss(): (lost: LostClimbLaterTap, climbName: string | undefined) => OnClimbLaterFailure {
  const wordsFor = useClimbLaterLossWords();
  const { showToast } = useToast();
  const tell = useTell();
  const navigationRef = useNavigationContainerRef();
  return useCallback(
    (lost, climbName) => (reason) => {
      const words = wordsFor(resolveClimbLaterLoss(lost, reason));
      if (navigationRef.isReady() && isToastInSight(navigationRef.getRootState())) {
        showToast(words, 'error');
      } else {
        void tell(words, climbName);
      }
    },
    [wordsFor, showToast, tell, navigationRef],
  );
}
