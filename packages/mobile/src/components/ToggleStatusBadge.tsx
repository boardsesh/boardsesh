import { memo } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import type { TFunction } from 'i18next';
import { Icon } from './Icon';
import type { IconName } from './icon-map';
import { useTheme } from '../providers/theme-provider';
import type { AscentStatusValue } from '../lib/ascent-status-utils';

export type ToggleStatusBadgeSize = 'lg' | 'sm';

/** Disc and glyph per button size: 14/9 on the 48pt player button, 11/7 on the 44pt one and the MiniPlayer's. */
export const TOGGLE_STATUS_BADGE_METRICS: Record<ToggleStatusBadgeSize, { disc: number; glyph: number }> = {
  lg: { disc: 14, glyph: 9 },
  sm: { disc: 11, glyph: 7 },
};

/**
 * The toggle's label with the mirror's result after it: "Mirror climb. Mirror
 * version sent." The badge itself is silent, so this is where it is spoken.
 */
export function mirrorToggleLabel(
  t: TFunction<'session'>,
  label: string,
  mirrorStatus: AscentStatusValue | null,
): string {
  switch (mirrorStatus) {
    case 'flash':
      return t('playView.actionBar.mirrorBadgeFlashedAria', { label });
    case 'send':
      return t('playView.actionBar.mirrorBadgeSentAria', { label });
    case 'attempt':
      return t('playView.actionBar.mirrorBadgeTriedAria', { label });
    default:
      return label;
  }
}

/**
 * The row glyphs without their rings: the disc is the ring here, and a circled
 * glyph inside it read as two circles at 9pt. Same shapes, so ⚡ ✓ ✕ still match
 * the climb rows.
 */
const BADGE_STATUS_ICON: Record<AscentStatusValue, IconName> = {
  flash: 'flash.fill',
  send: 'check.small',
  attempt: 'close',
};

type ToggleStatusBadgeProps = {
  status: AscentStatusValue;
  size: ToggleStatusBadgeSize;
  /** The bar behind the button, so the disc reads as cut out of it. Defaults to the player's background. */
  backgroundColor?: ColorValue;
};

/**
 * A status glyph on a toggle's bottom-trailing corner, in a disc the bar's
 * colour with a 1pt separator outline. It sits inside the button's own box, so
 * it stays in the action bar and never over the board art. Drawn only: the
 * button's label says the status, and it takes no touch.
 */
export const ToggleStatusBadge = memo(function ToggleStatusBadge({
  status,
  size,
  backgroundColor,
}: ToggleStatusBadgeProps) {
  const { systemColors } = useTheme();
  const { disc, glyph } = TOGGLE_STATUS_BADGE_METRICS[size];
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="toggle-status-badge"
      style={[
        styles.badge,
        {
          width: disc,
          height: disc,
          borderRadius: disc / 2,
          backgroundColor: backgroundColor ?? systemColors.secondaryBackground,
          borderColor: systemColors.separator,
        },
      ]}
    >
      <Icon maxFontSizeMultiplier={1} name={BADGE_STATUS_ICON[status]} size={glyph} color={systemColors.label} />
    </View>
  );
});

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    end: 0,
    bottom: 0,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
