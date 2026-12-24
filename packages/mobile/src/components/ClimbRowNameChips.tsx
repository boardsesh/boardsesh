// The chips a climb row's name line adds for a climb that is not in the lists any
// more, or that lost a hold.

import { memo } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../providers/theme-provider';
import { climbChipStyles } from './DraftChip';
import { Icon } from './Icon';
import { Text } from './Text';

/** Spacing from the neighbour a chip sits beside; the chip itself carries none. */
type ChipProps = { style?: StyleProp<ViewStyle> };

/**
 * "Hidden" chip for a climb the community voted out of the browse lists. It only
 * ever appears on the surfaces that still show such a climb — an explicit name
 * search, the setter's own climbs, a direct link — so it answers the question
 * those rows raise: why is this one no longer in the list?
 *
 * Memoized over a hoisted style, so a row that isn't hidden pays nothing and a hidden
 * one renders the chip once per mount.
 */
export const HiddenChip = memo(function HiddenChip({ style }: ChipProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();

  return (
    <View
      style={[climbChipStyles.chip, { backgroundColor: systemColors.fill }, style]}
      accessibilityRole="text"
      accessibilityLabel={t('mobile.hidden.chip')}
      testID="climb-row-hidden-chip"
    >
      <Icon name="visibility.off" size={11} color={systemColors.secondaryLabel} />
      <Text variant="caption2" numberOfLines={1} color={systemColors.secondaryLabel}>
        {t('mobile.hidden.chip')}
      </Text>
    </View>
  );
});

/**
 * "N holds gone" chip for a climb whose spray wall was reset under it (SW-13).
 * It answers the question the row otherwise raises silently — why this climb no
 * longer works — and points at the remix flow on the climb itself.
 *
 * Unlike `HiddenChip` it carries the count, a single primitive, so `React.memo` still skips it on every unrelated parent re-render.
 *
 * Same neutral `fill` / `secondaryLabel` pair as `HiddenChip`, deliberately: the
 * row's one colour signal is the grade (see the note above `ASCENT_STATUS_ICON`),
 * and a warning-coloured chip here would compete with it.
 */
export const LostHoldsChip = memo(function LostHoldsChip({ count, style }: ChipProps & { count: number }) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();

  return (
    <View
      style={[climbChipStyles.chip, { backgroundColor: systemColors.fill }, style]}
      accessibilityRole="text"
      accessibilityLabel={t('mobile.lostHolds.chipAria', { count })}
      testID="climb-row-lost-holds-chip"
    >
      {/* Renders ✕-in-circle on both platforms — a removal marker, which is what a
          hold coming off the wall is. Named for the create-climb frame editor it
          was added for; reused here rather than minting a near-identical glyph. */}
      <Icon name="frame.remove" size={11} color={systemColors.secondaryLabel} />
      <Text variant="caption2" numberOfLines={1} color={systemColors.secondaryLabel}>
        {t('mobile.lostHolds.chip', { count })}
      </Text>
    </View>
  );
});
