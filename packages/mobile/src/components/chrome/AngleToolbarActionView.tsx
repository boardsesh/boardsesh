import { StyleSheet } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { LargeContentViewer } from '../LargeContentViewer';
import { Text } from '../Text';
import { GlassToolbarAction } from './GlassActionToolbar';

/**
 * The "40°" glass toolbar button, drawn from props so the app and the view
 * stories share it. Its slot is a fixed size, so the label is capped, and the
 * Large Content Viewer shows the angle to climbers who need it bigger.
 */
export function AngleToolbarActionView({
  angle,
  accessibilityLabel,
  onPress,
}: {
  angle: number;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const { systemColors } = useTheme();
  return (
    <GlassToolbarAction onPress={onPress} accessibilityLabel={accessibilityLabel}>
      <LargeContentViewer title={accessibilityLabel} onActivate={onPress}>
        <Text
          variant="caption1"
          numeric
          numberOfLines={1}
          maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
          style={[styles.angleText, { color: systemColors.label }]}
        >
          {angle}°
        </Text>
      </LargeContentViewer>
    </GlassToolbarAction>
  );
}

const styles = StyleSheet.create({ angleText: { fontWeight: '700' } });
