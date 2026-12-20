import { memo } from 'react';
import { View } from 'react-native';
import { ActivityIndicator } from './ActivityIndicator';
import { Icon } from './Icon';
import type { IconName } from './icon-map';
import { insetGroupedRowStyles } from './InsetGroupedList';
import { PressableSurface } from './PressableSurface';
import { Text } from './Text';
import { useTheme } from '../providers/theme-provider';

export type InsetGroupedActionRowProps = {
  label: string;
  onPress: () => void;
  /** A leading glyph. Pair a list of icon rows with `separatorInset="regular"`, plain rows with `"gutter"`. */
  icon?: IconName;
  /** Unlink, Delete: the label in the error colour, as iOS Settings draws them. */
  destructive?: boolean;
  disabled?: boolean;
  /** A spinner at the trailing edge while the action runs; taps are swallowed. */
  loading?: boolean;
  accessibilityHint?: string;
  testID?: string;
};

/**
 * A secondary or destructive action as a row in an `InsetGroupedList`, the way
 * iOS Settings puts "Sign Out" or "Delete Account" at the end of a page. For the
 * actions that are neither a sheet's way out nor its one primary action, which
 * go in the top bar. See docs/mobile/mobile-sheets-vs-routes.md, "Where actions go".
 */
export const InsetGroupedActionRow = memo(function InsetGroupedActionRow({
  label,
  onPress,
  icon,
  destructive = false,
  disabled = false,
  loading = false,
  accessibilityHint,
  testID,
}: InsetGroupedActionRowProps) {
  const { systemColors, brandColors } = useTheme();
  const color = destructive ? brandColors.error : systemColors.accent;
  const inert = disabled || loading;
  return (
    <PressableSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inert, busy: loading }}
      onPress={onPress}
      disabled={inert}
      feedback="opacity"
      style={insetGroupedRowStyles.row}
    >
      {icon ? (
        <View style={insetGroupedRowStyles.leading}>
          <Icon name={icon} size={20} color={color} />
        </View>
      ) : null}
      <View style={insetGroupedRowStyles.text}>
        <Text variant="body" color={color}>
          {label}
        </Text>
      </View>
      {loading ? <ActivityIndicator size="small" /> : null}
    </PressableSurface>
  );
});
