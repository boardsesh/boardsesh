import { memo } from 'react';
import { StyleSheet, type ColorValue } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { MIN_TOUCH_TARGET } from '../../../theme/touch-target';
import { Icon } from '../../Icon';
import type { IconName } from '../../icon-map';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';

const SIZE = 36;
/** Between two of them, so that the room a finger needs around each stays its own. */
export const HEAD_PILL_GAP = MIN_TOUCH_TARGET - SIZE;
const GROUND = { dark: 'rgba(255,255,255,0.15)', light: 'rgba(0,0,0,0.07)' };

type HeadPillProps = {
  icon: IconName;
  iconColor?: ColorValue;
  /** Without words it is a round button. */
  words?: string | null;
  accessibilityLabel: string;
  /** Left out for a button that is never on or off. */
  isSelected?: boolean;
  isDisabled?: boolean;
  onPress: () => void;
};

/** A button on the light of the page's head. */
export const HeadPill = memo(function HeadPill({
  icon,
  iconColor,
  words,
  accessibilityLabel,
  isSelected,
  isDisabled = false,
  onPress,
}: HeadPillProps) {
  const { systemColors, colorScheme } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      disabled={isDisabled}
      feedback="opacity"
      hitSlop={HEAD_PILL_GAP / 2}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: isSelected, disabled: isDisabled }}
      style={[styles.pill, { backgroundColor: GROUND[colorScheme] }, words ? null : styles.round]}
    >
      <Icon name={icon} size={17} color={iconColor ?? systemColors.label} />
      {words ? (
        <Text variant="subheadline" emphasized numeric>
          {words}
        </Text>
      ) : null}
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  pill: {
    minHeight: SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.full,
  },
  round: { width: SIZE, paddingHorizontal: 0 },
});
