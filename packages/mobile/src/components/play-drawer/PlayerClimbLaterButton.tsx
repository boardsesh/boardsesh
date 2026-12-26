import { useTranslation } from 'react-i18next';
import { useClimbLaterSave, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useTheme } from '../../providers/theme-provider';
import { ActionButton, type ButtonSize } from '../drawer-action-bar/DrawerActionBar';
import type { PlayerClimbLater } from './use-player-climb-later';

/**
 * Climb later on the player's bar (#6002), in the place the heart had. It reads the
 * save itself, so a tap renders the button and not the bar. It does so while the
 * list still loads too: a tap then saves, and has to fill the bookmark. A server
 * without Climb later leaves it in its place, greyed out.
 */
export function PlayerClimbLaterButton({
  climbLater: { target, toggle },
  size,
}: {
  climbLater: PlayerClimbLater;
  size: ButtonSize;
}) {
  const { t } = useTranslation('common');
  const { brandColors } = useTheme();
  const isSaved = useClimbLaterSave(target).save !== undefined;
  const isUnsupported = useClimbLaterStatus() === 'unsupported';
  return (
    <ActionButton
      size={size}
      iconName={isSaved ? 'saved.fill' : 'save'}
      onPress={toggle}
      disabled={isUnsupported}
      active={isSaved}
      iconColor={isSaved ? brandColors.primary : undefined}
      // The name stays; `selected` says whether the climb is on the list.
      accessibilityLabel={t('climbLater.title')}
      accessibilityHint={isSaved ? undefined : t('climbLater.hint')}
      testID="player-climb-later"
    />
  );
}
