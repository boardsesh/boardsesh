import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimbLaterFailure } from '../lib/climb-later/climb-later-session';

/** What the lost tap was for: putting the climb on the list, or taking it off. */
export type LostClimbLaterTap = 'save' | 'removal';

/** A lost tap as the climber hears of it. After a lost removal the climb is still on the list. */
export type ClimbLaterLoss = ClimbLaterFailure | 'notRemoved';

export function resolveClimbLaterLoss(lost: LostClimbLaterTap, reason: ClimbLaterFailure): ClimbLaterLoss {
  return lost === 'removal' && reason === 'failed' ? 'notRemoved' : reason;
}

/** The words for a lost tap, for the toast, the dialog and the player's line alike. */
export function useClimbLaterLossWords(): (loss: ClimbLaterLoss) => string {
  const { t } = useTranslation('common');
  return useCallback(
    (loss) => {
      switch (loss) {
        case 'full':
          return t('climbLater.errors.full');
        case 'failed':
          return t('climbLater.errors.failed');
        case 'notRemoved':
          return t('climbLater.errors.notRemoved');
      }
    },
    [t],
  );
}
