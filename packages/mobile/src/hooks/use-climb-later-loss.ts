import { useCallback } from 'react';
import { useNavigationContainerRef } from 'expo-router';
import type { OnClimbLaterFailure } from '../lib/climb-later/climb-later-session';
import { isToastInSight } from '../lib/toast-in-sight';
import { useToast } from '../providers/toast-provider';
import { resolveClimbLaterLoss, useClimbLaterLossWords, type LostClimbLaterTap } from './use-climb-later-loss-words';
import { useTell } from './use-tell';

/** The dialogs that are up or wait for their turn, by what they say. */
const beingTold = new Set<string>();

/**
 * Says why a Climb later tap was lost, for the climb named: a toast where one can
 * be seen, and a dialog where it cannot. That is asked when the reason arrives and
 * not at the tap, which can be hours earlier. Dialogs queue, so a few fast taps on
 * one climb get one between them. The same function until the language changes.
 */
export function useClimbLaterLoss(): (lost: LostClimbLaterTap, climbName: string | undefined) => OnClimbLaterFailure {
  const wordsFor = useClimbLaterLossWords();
  const { showToast } = useToast();
  const tell = useTell();
  const navigationRef = useNavigationContainerRef();
  const tellOnce = useCallback(
    async (words: string, climbName: string | undefined) => {
      const told = JSON.stringify([words, climbName]);
      if (beingTold.has(told)) {
        return;
      }
      beingTold.add(told);
      try {
        await tell(words, climbName);
      } finally {
        beingTold.delete(told);
      }
    },
    [tell],
  );
  return useCallback(
    (lost, climbName) => (reason) => {
      const words = wordsFor(resolveClimbLaterLoss(lost, reason));
      if (navigationRef.isReady() && isToastInSight(navigationRef.getRootState())) {
        showToast(words, 'error');
      } else {
        void tellOnce(words, climbName);
      }
    },
    [wordsFor, showToast, tellOnce, navigationRef],
  );
}
