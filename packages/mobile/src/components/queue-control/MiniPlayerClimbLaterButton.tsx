import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useSegments } from 'expo-router';
import type { Climb } from '@boardsesh/queue';
import { useRunAvailableClimbAction } from '../../hooks/use-climb-target-availability';
import { useClimbLaterSave, useClimbLaterStatus } from '../../hooks/use-climb-later-saves';
import { useClimbLaterTaps } from '../../hooks/use-climb-later-taps';
import { climbLaterTargetOf } from '../../lib/climb-later/climb-later-target';
import { isPlayerRoute } from '../../lib/route-segments';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { MiniPlayerIconButton, WIDE_SECONDARY_GLYPH_SIZE } from './MiniPlayerIconButton';

/**
 * Climb later on the bar (#6002), in the place the heart had. It says what happened
 * in a toast, which stands above the bar. It reads the save while the list still
 * loads too: a tap then saves, and has to fill the bookmark. A server without Climb
 * later leaves it in its place, greyed out.
 */
export function MiniPlayerClimbLaterButton({
  climb,
  climbBoard,
  size,
  wideLayout,
}: {
  climb: Climb;
  climbBoard: BoardConfig;
  size: number;
  wideLayout: boolean;
}) {
  const { t } = useTranslation('common');
  const { brandColors, systemColors } = useTheme();
  const { toggle } = useClimbLaterTaps();
  const isSaved = useClimbLaterSave(climbLaterTargetOf(climb, climbBoard)).save !== undefined;
  const isUnsupported = useClimbLaterStatus() === 'unsupported';
  const runClimbAction = useRunAvailableClimbAction(climb, climbBoard);
  // On a tablet the bar stays under the player, where iOS draws a toast behind it.
  const quiet = isPlayerRoute(useSegments());
  const save = useCallback(
    () =>
      toggle(climbLaterTargetOf(climb, climbBoard, climb.mirrored === true), 'player', {
        quiet,
        climbName: climb.name,
      }),
    [toggle, climb, climbBoard, quiet],
  );
  const handlePress = useCallback(() => runClimbAction(save), [runClimbAction, save]);
  const resolveColor = () => {
    if (isSaved) {
      return brandColors.primary;
    }
    return wideLayout ? systemColors.secondaryLabel : undefined;
  };
  return (
    <MiniPlayerIconButton
      iconName={isSaved ? 'saved.fill' : 'save'}
      iconColor={resolveColor()}
      iconSize={wideLayout ? WIDE_SECONDARY_GLYPH_SIZE : undefined}
      selected={isSaved}
      accessibilityLabel={t('climbLater.title')}
      onPress={handlePress}
      disabled={isUnsupported}
      size={size}
    />
  );
}
