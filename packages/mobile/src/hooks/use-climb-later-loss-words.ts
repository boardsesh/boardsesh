import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/** What the lost tap was for: putting the climb on the list, or taking it off. */
export type LostClimbLaterTap = 'save' | 'removal';

/** A lost tap as the climber hears of it. After a lost removal the climb is still on the list. */
export type ClimbLaterLoss = 'failed' | 'notRemoved';

export function resolveClimbLaterLoss(lost: LostClimbLaterTap): ClimbLaterLoss {
  return lost === 'removal' ? 'notRemoved' : 'failed';
}

/** The words for a lost tap, for the toast, the dialog and the player's line alike. */
export function useClimbLaterLossWords(): (loss: ClimbLaterLoss) => string {
  const { t } = useTranslation('common');
  return useCallback(
    (loss) => {
      switch (loss) {
        case 'failed':
          return t('climbLater.errors.failed');
        case 'notRemoved':
          return t('climbLater.errors.notRemoved');
      }
    },
    [t],
  );
}
