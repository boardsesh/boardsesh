import { PressableSurface } from '../PressableSurface';
import { memo, useCallback } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from '../Text';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { useTheme } from '../../providers/theme-provider';
import { hapticSelection } from '../../lib/haptics';
import { borderRadius, spacing } from '../../theme/tokens';

// Keep the whole target inside the banner's bounds; hitSlop is clipped by
// parent bounds and cannot provide a dependable close control on its own.
const CLOSE_TARGET_SIZE = Platform.OS === 'android' ? 48 : 44;

type OnboardingTipBannerProps = {
  /** Already-translated tip copy. */
  text: string;
  /** Already-translated accessibility label for the close button. */
  dismissLabel: string;
  /** Hide the banner. */
  onDismiss: () => void;
  /** Optional whole-banner action (e.g. open the board sheet). */
  onPress?: () => void;
  /** Leading glyph; defaults to a lightbulb. */
  icon?: IconName;
  /** Opaque surface for floating use (over arbitrary content) instead of the
   *  translucent in-list brand tint, which is too see-through off a solid list. */
  solid?: boolean;
  /** Layout override (margins) from the host surface. */
  style?: StyleProp<ViewStyle>;
};

/**
 * A dismissible just-in-time tip. Used for the board-history
 * reveal banner on Climbs and the contextual feature tips (workout / crew / record).
 * No animation, so it's Reduce-Motion-safe by construction; the copy + close
 * button are separate accessibility elements. The host owns the "show once"
 * flag — this is purely presentational.
 */
function OnboardingTipBannerComponent({
  text,
  dismissLabel,
  onDismiss,
  onPress,
  icon = 'lightbulb.fill',
  solid = false,
  style,
}: OnboardingTipBannerProps) {
  const { brandColors, systemColors } = useTheme();

  const handlePress = useCallback(() => {
    if (!onPress) {
      return;
    }
    hapticSelection();
    onPress();
  }, [onPress]);

  const body = (
    <>
      <Icon name={icon} size={20} color={brandColors.primary} />
      <Text variant="subheadline" color={systemColors.label} style={styles.text}>
        {text}
      </Text>
    </>
  );

  return (
    <View
      style={[
        styles.surface,
        {
          backgroundColor: solid ? systemColors.secondaryBackground : `${brandColors.primaryFill}14`,
          borderColor: `${brandColors.primary}33`,
        },
        style,
      ]}
    >
      {onPress ? (
        <PressableSurface
          style={styles.tappable}
          onPress={handlePress}
          accessibilityRole="button"
          accessibilityLabel={text}
        >
          {body}
        </PressableSurface>
      ) : (
        <View style={styles.tappable} accessible accessibilityLabel={text}>
          {body}
        </View>
      )}
      <PressableSurface
        onPress={onDismiss}
        accessibilityRole="button"
        accessibilityLabel={dismissLabel}
        style={styles.close}
      >
        <Icon name="close" size={16} color={systemColors.secondaryLabel} />
      </PressableSurface>
    </View>
  );
}

export const OnboardingTipBanner = memo(OnboardingTipBannerComponent);

const styles = StyleSheet.create({
  surface: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[3],
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tappable: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  text: {
    flex: 1,
  },
  close: {
    minWidth: CLOSE_TARGET_SIZE,
    minHeight: CLOSE_TARGET_SIZE,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
