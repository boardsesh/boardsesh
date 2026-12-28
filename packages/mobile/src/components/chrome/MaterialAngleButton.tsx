import { useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { Appbar } from 'react-native-paper';
import { useTheme } from '../../providers/theme-provider';
import { useCappedTextProps } from '../../hooks/use-capped-text-props';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Text } from '../Text';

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
    <Appbar.Action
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
  // Paper pins an action to a 40dp circle, which cuts "40°" to "4…" once text
  // grows. The circle is the floor here, not the size.
  action: {
    width: 'auto',
    minWidth: 40,
    flexShrink: 0,
  },
  text: {
    fontWeight: '700',
    textAlign: 'center',
  },
});
