import { memo, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { hapticLight } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { selectByVariant } from '../../theme/variants';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

const LABEL_VARIANT = { liquidGlass: 'footnote', material: 'label' } as const;

/**
 * The small text button under Home's sections, above the feed, that opens the Customize Home sheet. Not a `Button`:
 * the native one is as wide as its label on one line, which runs off the screen at the largest text sizes.
 */
export const HomeCustomizeButton = memo(function HomeCustomizeButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('common');
  const { brandColors, variant } = useTheme();
  const textVariant = selectByVariant(variant, LABEL_VARIANT);
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  const label = t('mobile.settings.homeSections.customize');
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      rippleColor={brandColors.primary}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.button}
      testID="home-customize"
    >
      <Icon
        name="view.options"
        size={16}
        color={brandColors.primary}
        textVariant={textVariant}
        maxFontSizeMultiplier={0}
      />
      <Text variant={textVariant} color={brandColors.primary} style={styles.label}>
        {label}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: 48,
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    marginBottom: spacing[2],
  },
  label: { flexShrink: 1 },
});
