// The "our guess, tap to confirm" button of a BottomActionBar: a dashed outline
// in the accent colour and no fill. Drawn by React Native on every platform,
// because neither the SwiftUI nor the Compose button can dash its outline. React
// Native owns the touch, so it is safe in a sheet footer as it is.
import { memo, useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../providers/theme-provider';
import { borderRadius, neutralRipple, opacity, spacing } from '../theme/tokens';
import { makeButtonPressHandler } from './Button.logic';
import { sizeConfig } from './Button.types';
import { BOTTOM_ACTION_MAX_FONT_SCALE } from './bottom-action-metrics';
import { Icon } from './Icon';
import type { IconName } from './icon-map';
import { Text } from './Text';

const BORDER_WIDTH = 2;

export type SuggestedActionButtonProps = {
  title: string;
  onPress: () => void;
  accessibilityLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  icon?: IconName;
  testID?: string;
  /** The bar's size for this slot: height and width or flex. */
  style?: ViewStyle;
};

export const SuggestedActionButton = memo(function SuggestedActionButton({
  title,
  onPress,
  accessibilityLabel,
  disabled = false,
  loading = false,
  icon,
  testID,
  style,
}: SuggestedActionButtonProps) {
  const { t } = useTranslation('common');
  const { brandColors, radii, m3 } = useTheme();
  const accent = brandColors.primary;
  const handlePress = makeButtonPressHandler({ onPress, disabled, loading, haptic: true });
  // The corner the platform's own button beside it has.
  const corner = Platform.OS === 'ios' ? radii.button : borderRadius.full;
  const surfaceStyle = useMemo(() => [styles.surface, { borderColor: accent, borderRadius: corner }], [accent, corner]);

  const ripple = useMemo(() => neutralRipple(m3.onSurface), [m3.onSurface]);

  return (
    // Its own padding and outline would count on top of its share of a row, and make it wider than the button beside it.
    <View style={style}>
      <Pressable
        testID={testID}
        onPress={handlePress}
        disabled={disabled || loading}
        accessibilityRole="button"
        accessibilityLabel={`${accessibilityLabel ?? title}, ${t('mobile.bottomActionBar.suggested')}`}
        accessibilityState={{ disabled: disabled || loading, busy: loading }}
        android_ripple={ripple}
        style={({ pressed }) => [
          surfaceStyle,
          pressed && Platform.OS !== 'android' ? styles.pressed : null,
          disabled && !loading ? styles.disabled : null,
        ]}
      >
        {loading ? <ActivityIndicator color={accent} /> : null}
        {!loading && icon ? (
          <Icon
            name={icon}
            size={sizeConfig.large.iconSize}
            color={accent}
            maxFontSizeMultiplier={BOTTOM_ACTION_MAX_FONT_SCALE}
          />
        ) : null}
        <Text
          variant={Platform.OS === 'ios' ? 'body' : 'subheadline'}
          emphasized
          color={accent}
          numberOfLines={1}
          adjustsFontSizeToFit
          maxFontSizeMultiplier={BOTTOM_ACTION_MAX_FONT_SCALE}
          style={styles.title}
        >
          {title}
        </Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  surface: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    borderWidth: BORDER_WIDTH,
    borderStyle: 'dashed',
    // Clips Android's ripple to the outline.
    overflow: 'hidden',
  },
  title: { flexShrink: 1 },
  pressed: { opacity: opacity.subtle },
  disabled: { opacity: opacity.disabled },
});
