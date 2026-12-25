import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { GhostNudge } from './place-ghost';

/** The steps for climbers who don't drag, on buttons and as a screen reader's actions. */
export function useNudgeNames(): Record<GhostNudge, string> {
  const { t } = useTranslation('video');
  return useMemo(
    () => ({
      left: t('lineUp.nudge.left'),
      right: t('lineUp.nudge.right'),
      up: t('lineUp.nudge.up'),
      down: t('lineUp.nudge.down'),
      bigger: t('lineUp.nudge.bigger'),
      smaller: t('lineUp.nudge.smaller'),
      turnLeft: t('lineUp.nudge.turnLeft'),
      turnRight: t('lineUp.nudge.turnRight'),
    }),
    [t],
  );
}
