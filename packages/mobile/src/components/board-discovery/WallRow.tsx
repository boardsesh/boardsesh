import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

/** One action row in the board detail sheet: an icon, a label and an optional hint under it. */
export function WallRow({
  icon,
  label,
  hint,
  accessibilityLabel,
  showSeparator,
  onPress,
  testID,
}: {
  icon: IconName;
  label: string;
  hint?: string;
  accessibilityLabel?: string;
  showSeparator: boolean;
  /** Absent: a row that only says something (Reported), drawn without a chevron. */
  onPress?: () => void;
  testID?: string;
}) {
  const { systemColors } = useTheme();
  const body = (
    <>
      <Icon name={icon} size={20} color={systemColors.secondaryLabel} />
      <View style={styles.wallRowText}>
        <Text variant="body" color={onPress ? systemColors.label : systemColors.secondaryLabel}>
          {label}
        </Text>
        {hint ? (
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {hint}
          </Text>
        ) : null}
      </View>
      {onPress ? <NavigationChevron /> : null}
    </>
  );
  const separator = showSeparator
    ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: systemColors.separator }
    : null;
  if (!onPress) {
    return (
      <View style={[styles.wallRow, separator]} accessible accessibilityLabel={hint ? `${label}, ${hint}` : label}>
        {body}
      </View>
    );
  }
  return (
    <PressableSurface
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={hint}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.wallRow, separator, pressed ? { opacity: 0.6 } : null]}
    >
      {body}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  wallRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    // 44pt minimum tap target with room for the two-line label.
    paddingVertical: spacing[3],
  },
  wallRowText: {
    flex: 1,
    gap: spacing[1],
  },
});
