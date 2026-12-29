import { useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Text } from '../Text';
import { MATERIAL_APP_BAR_ACTION_SIZE, MaterialAppBarAction } from './MaterialAppBarAction';

/** The degree label as an app-bar action, as wide as the label needs. */
export function MaterialAngleButton({
  angle,
  accessibilityLabel,
  onPress,
}: {
  angle: number;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { systemColors } = useTheme();
  const { style: cappedStyle, ...cappedText } = useCappedTextProps('title3', CHROME_LABEL_MAX_FONT_SCALE);
  const angleIcon = useCallback(
    () => (
      <Text
        variant="title3"
        numeric
        numberOfLines={1}
        {...cappedText}
        style={[cappedStyle, styles.text, { color: systemColors.label }]}
      >
        {angle}°
      </Text>
    ),
    [angle, systemColors.label, cappedStyle, cappedText.allowFontScaling, cappedText.maxFontSizeMultiplier],
  );

  return (
    <MaterialAppBarAction
      icon={angleIcon}
      // Paper's animated icon wrapper fixes custom content to 24dp;
      // the degree label needs the action's full width.
      animated={false}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      style={styles.action}
    />
  );
}

const styles = StyleSheet.create({
  // An action is a 48dp circle, which cuts "40°" to "4…" once text grows. The
  // circle is the floor here, not the size.
  action: {
    width: 'auto',
    minWidth: MATERIAL_APP_BAR_ACTION_SIZE,
    flexShrink: 0,
  },
  text: {
    fontWeight: '700',
    // Keeps a grown label off its neighbours: the action's own margin is only 2dp.
    paddingHorizontal: spacing[1],
    textAlign: 'center',
  },
});
