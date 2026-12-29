import { Platform, StyleSheet, View } from 'react-native';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { drawerActionBarStyles } from '../drawer-action-bar/DrawerActionBar';
import { useTheme } from '../../providers/theme-provider';
import { glassSize } from '../../theme/layout';
import { MIN_TOUCH_TARGET } from '../../theme/touch-target';
import { spacing } from '../../theme/tokens';

type AnglePillProps = {
  angle: number;
  onPress: () => void;
  accessibilityLabel: string;
  /**
   * The MiniPlayer's one-control slot (#6940): tighter padding so "70°" fits,
   * and the label held at its size so it can't outgrow the slot.
   */
  compact?: boolean;
};

/**
 * The angle as a neutral, label-only outlined capsule (no colour fill), the
 * player's mini inline tier. The player's small row and the MiniPlayer draw the
 * same one.
 *
 * Android puts the 32dp capsule inside a real 48dp target: TalkBack and the
 * accessibility scanner read the view's own bounds, not its `hitSlop`.
 */
export function AnglePill({ angle, onPress, accessibilityLabel, compact = false }: AnglePillProps) {
  const { systemColors } = useTheme();
  const pillStyle = [styles.pill, compact ? styles.compact : null, { borderColor: systemColors.separator }];
  const label = (
    <Text
      emphasized
      variant="caption1"
      color={systemColors.secondaryLabel}
      maxFontSizeMultiplier={compact ? 1 : undefined}
    >
      {angle}°
    </Text>
  );
  if (Platform.OS === 'android') {
    return (
      <PressableSurface
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [styles.target, pressed && drawerActionBarStyles.actionButtonPressed]}
      >
        <View style={pillStyle}>{label}</View>
      </PressableSurface>
    );
  }
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      // A label-only mini pill (32pt); hit-slop lifts the tap target back to
      // the 44pt floor without growing the visual chip.
      hitSlop={compact ? 6 : 8}
      style={({ pressed }) => [pillStyle, pressed && drawerActionBarStyles.actionButtonPressed]}
    >
      {label}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  target: {
    minWidth: MIN_TOUCH_TARGET,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: MIN_TOUCH_TARGET / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    height: glassSize.mini,
    borderRadius: glassSize.mini / 2,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  compact: {
    paddingHorizontal: spacing[2],
  },
});
