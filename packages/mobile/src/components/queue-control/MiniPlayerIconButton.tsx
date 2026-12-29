import type { ReactNode } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { opacity } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { miniPlayerControlHitSlop } from './mini-player-slot-size';

type MiniPlayerIconButtonProps = {
  iconName: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  /** A toggle that is on (Mirror): VoiceOver says "selected". */
  selected?: boolean;
  size: number;
  iconColor?: ColorValue;
  /** The glyph's point size. The iPhone bar draws every control at 22pt. */
  iconSize?: number;
  /** Drawn on the button's corner, inside its box. Visual only: say it in the label. */
  badge?: ReactNode;
};

/**
 * The glyphs on a wide bar (Music's iPad layout): ⏮ ⏭ filled and a size up,
 * the climber's other buttons a size down in the secondary label colour, so
 * the transport and ✓ carry the bar.
 */
export const WIDE_TRANSPORT_GLYPH_SIZE = 24;
export const WIDE_SECONDARY_GLYPH_SIZE = 19;
export const PHONE_GLYPH_SIZE = 22;
/** How far past the glyph's box a corner badge's anchor reaches. */
const BADGE_ANCHOR_OUTSET = 6;

/** A borderless platter control, drawn like the tick beside it: UIKit supplies the glass. */
export function MiniPlayerIconButton({
  iconName,
  accessibilityLabel,
  onPress,
  disabled = false,
  selected,
  size,
  iconColor,
  iconSize = PHONE_GLYPH_SIZE,
  badge,
}: MiniPlayerIconButtonProps) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      hitSlop={miniPlayerControlHitSlop(size, 4)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={selected === undefined ? { disabled } : { disabled, selected }}
      style={[styles.action, { width: size, height: size }, disabled ? styles.disabled : null]}
    >
      <Icon maxFontSizeMultiplier={1} name={iconName} size={iconSize} color={iconColor ?? systemColors.label} />
      {badge ? (
        // Centred over the glyph and a touch larger, so the mark sits on the
        // glyph's corner rather than the far corner of a wide slot.
        <View
          pointerEvents="none"
          style={[
            styles.badgeAnchor,
            { width: iconSize + BADGE_ANCHOR_OUTSET, height: iconSize + BADGE_ANCHOR_OUTSET },
          ]}
        >
          {badge}
        </View>
      ) : null}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  action: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: opacity.disabled,
  },
  badgeAnchor: {
    position: 'absolute',
  },
});
