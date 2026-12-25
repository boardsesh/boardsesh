import { useTheme } from '../../providers/theme-provider';
import { useVariantValue } from '../../theme/variants';
import { SIZES, type ButtonSize, drawerActionBarStyles } from '../drawer-action-bar/DrawerActionBar';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';

type PlayerShareButtonProps = {
  size: ButtonSize;
  onPress: () => void;
  accessibilityLabel: string;
};

// The share glyph resolves to the native iOS share symbol (square.and.arrow.up) on
// iOS and the Material Design share icon on Android — Icon picks per platform from
// the shared icon-map.
export function PlayerShareButton({ size, onPress, accessibilityLabel }: PlayerShareButtonProps) {
  const { dim, icon } = SIZES[size];
  const { systemColors } = useTheme();
  const shareColor = useVariantValue({ liquidGlass: systemColors.label, material: systemColors.secondaryLabel });
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        drawerActionBarStyles.actionButton,
        { width: dim, height: dim, borderRadius: dim / 2 },
        pressed && drawerActionBarStyles.actionButtonPressed,
      ]}
    >
      <Icon maxFontSizeMultiplier={1} name="share" size={icon} color={shareColor} />
    </PressableSurface>
  );
}
