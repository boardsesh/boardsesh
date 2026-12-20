import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { GlassSurface } from '../GlassSurface';
import { GlassIconButton } from '../GlassIconButton';
import { PressableSurface } from '../PressableSurface';
import { Icon } from '../Icon';
import { Text } from '../Text';
import { useTheme } from '../../providers/theme-provider';
import { useNativeGlass } from '../../hooks/use-native-glass';
import { hapticSelection } from '../../lib/haptics';
import { shadows } from '../../theme/tokens';
import { glassSize } from '../../theme/layout';

const PILL_HEIGHT = glassSize.standard;
const PILL_RADIUS = PILL_HEIGHT / 2;

type PlaylistSaveButtonProps = {
  isSaved: boolean;
  onToggle: () => void;
  /** Collapsed colour header and Material's app bar: the icon alone, like the
   *  other header controls. Expanded: a labelled glass pill, "+ Save" / "✓ Saved". */
  collapsed?: boolean;
};

/**
 * Save / Saved for someone else's playlist (#8387), beside Play in the header.
 * Labelled, never tucked into ⋯: saving is the one thing a climber does with a
 * playlist they found. Saving writes a pin, so it lands in their Saved grid.
 */
export const PlaylistSaveButton = memo(function PlaylistSaveButton({
  isSaved,
  onToggle,
  collapsed,
}: PlaylistSaveButtonProps) {
  const { t } = useTranslation('playlists');
  const { systemColors, actionColors } = useTheme();
  const nativeGlass = useNativeGlass();
  const label = isSaved ? t('save.saved') : t('save.save');
  const accessibilityLabel = isSaved ? t('save.unsaveAriaLabel') : t('save.saveAriaLabel');
  const iconName = isSaved ? 'check.small' : 'plus';
  // Same colour policy as the pin and Done: label on glass, brand on Material.
  const actionColor = actionColors.pin;
  const handlePress = useCallback(() => {
    hapticSelection();
    onToggle();
  }, [onToggle]);

  if (collapsed) {
    return (
      <GlassIconButton
        iconName={iconName}
        iconColor={actionColor}
        onPress={handlePress}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ selected: isSaved }}
        fallbackColor={systemColors.fill}
      />
    );
  }

  return (
    <PressableSurface
      onPress={handlePress}
      feedback="scale"
      scaleTo={0.96}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected: isSaved }}
      style={styles.press}
    >
      <View
        style={[
          styles.pill,
          !nativeGlass && shadows.sm,
          !nativeGlass && { borderWidth: StyleSheet.hairlineWidth, borderColor: systemColors.separator },
        ]}
      >
        <GlassSurface
          glassEffectStyle="regular"
          fallbackColor={systemColors.fill}
          borderRadius={PILL_RADIUS}
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
        <Icon name={iconName} size={18} color={actionColor} />
        <Text emphasized variant="subheadline" color={actionColor}>
          {label}
        </Text>
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  press: {
    height: PILL_HEIGHT,
    justifyContent: 'center',
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: PILL_HEIGHT,
    borderRadius: PILL_RADIUS,
    paddingHorizontal: 16,
    gap: 6,
  },
});
