import { PressableSurface } from '../PressableSurface';
import type { ReactNode } from 'react';
import { StyleSheet, View, type ColorValue, type ViewStyle } from 'react-native';
import { Icon } from '../Icon';
import { ActivityIndicator } from '../ActivityIndicator';
import type { IconName } from '../icon-map';
import { useTheme } from '../../providers/theme-provider';
import { opacity, spacing } from '../../theme/tokens';
import { glassSize } from '../../theme/layout';
import { MIN_TOUCH_TARGET } from '../../theme/touch-target';
import { useVariantValue } from '../../theme/variants';

// Shared building blocks for the Play Drawer and Create Drawer action bars: the
// circular icon button, its size scale, and the two-row container/row styles.
// Both bars import these so the layout grammar never drifts between them.
//
// These bars sit INSIDE a sheet, not floating over content, so they ride the
// inline size tier (`inlinePrimary` and the platform's touch floor) — distinct
// from the floating chrome's hero/standard tier.

export type ButtonSize = 'lg' | 'sm';

export const SIZES: Record<ButtonSize, { dim: number; icon: number }> = {
  lg: { dim: glassSize.inlinePrimary, icon: 28 },
  sm: { dim: MIN_TOUCH_TARGET, icon: 22 },
};

/** What a button draws (its active fill, the box its badge sits on) stays this big inside a larger target. */
const DRAWN_SIZE: Record<ButtonSize, number> = { lg: glassSize.inlinePrimary, sm: glassSize.inline };

/** One small button to the next is 52pt on every platform: a larger target takes its room from the gap. */
const SECONDARY_ROW_PITCH = glassSize.inline + spacing[2];
const SECONDARY_ROW_GAP = SECONDARY_ROW_PITCH - SIZES.sm.dim;

type ActionButtonProps = {
  iconName: IconName;
  size: ButtonSize;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  activeColor?: string;
  iconColor?: ColorValue;
  accessibilityLabel: string;
  /**
   * Why the button is unavailable. A disabled icon-only button is ~1.1:1
   * against the sheet and carries no explanation, so a gated action needs one.
   */
  accessibilityHint?: string;
  /** Swap the glyph for a spinner while the action's work is in flight. */
  busy?: boolean;
  /**
   * Makes the button a toggle: `togglebutton` role with `checked` state, which
   * is what VoiceOver/TalkBack read as "on"/"off". Omitted → a plain button.
   */
  checked?: boolean;
  /** Spoken after the label, e.g. the heatmap's current mode. */
  accessibilityValueText?: string;
  testID?: string;
  /**
   * Drawn over the glyph, inside the pressable, so it presses with the button
   * (a count badge on the corner). Visual only: say its meaning in the label.
   */
  badge?: ReactNode;
};

export function ActionButton({
  iconName,
  size,
  onPress,
  disabled = false,
  active = false,
  activeColor,
  iconColor,
  accessibilityLabel,
  accessibilityHint,
  busy = false,
  checked,
  accessibilityValueText,
  testID,
  badge,
}: ActionButtonProps) {
  const { systemColors } = useTheme();
  const neutralActionColor = useVariantValue({
    liquidGlass: systemColors.label,
    material: systemColors.secondaryLabel,
  });
  const defaultIconColor = busy ? systemColors.secondaryLabel : neutralActionColor;
  const { dim, icon } = SIZES[size];
  const buttonStyle: ViewStyle[] = [
    drawerActionBarStyles.actionButton,
    { width: dim, height: dim, borderRadius: dim / 2 },
  ];
  const inset = (dim - DRAWN_SIZE[size]) / 2;
  const activeFill = active && activeColor ? `${activeColor}20` : undefined;
  if (activeFill && inset === 0) {
    buttonStyle.push({ backgroundColor: activeFill });
  }
  const drawnBox: ViewStyle = { position: 'absolute', top: inset, bottom: inset, left: inset, right: inset };

  const resolvedColor = disabled
    ? systemColors.tertiaryLabel
    : (iconColor ?? (active && activeColor ? activeColor : defaultIconColor));

  return (
    <PressableSurface
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={checked === undefined ? 'button' : 'togglebutton'}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={checked === undefined ? { disabled, selected: active, busy } : { disabled, checked, busy }}
      accessibilityValue={accessibilityValueText ? { text: accessibilityValueText } : undefined}
      style={({ pressed }) => [
        ...buttonStyle,
        disabled && drawerActionBarStyles.actionButtonDisabled,
        pressed && !disabled && drawerActionBarStyles.actionButtonPressed,
      ]}
    >
      {activeFill && inset > 0 ? (
        <View
          pointerEvents="none"
          style={[drawnBox, { borderRadius: DRAWN_SIZE[size] / 2, backgroundColor: activeFill }]}
        />
      ) : null}
      {busy ? (
        <ActivityIndicator size="small" color={resolvedColor} />
      ) : (
        <Icon maxFontSizeMultiplier={1} name={iconName} size={icon} color={resolvedColor} />
      )}
      {badge && inset > 0 ? (
        <View pointerEvents="none" style={drawnBox}>
          {badge}
        </View>
      ) : (
        badge
      )}
    </PressableSurface>
  );
}

export const drawerActionBarStyles = StyleSheet.create({
  container: {
    // Colour comes from the theme separator at the call site (adapts to dark mode).
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  rowPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
  },
  primarySlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SECONDARY_ROW_GAP,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[3],
  },
  spacer: {
    flex: 1,
  },
  actionButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonDisabled: {
    opacity: opacity.disabled,
  },
  actionButtonPressed: {
    opacity: 0.6,
    transform: [{ scale: 0.9 }],
  },
});
