import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';

const ROWS = [0, 1];

/** Two placeholder rows while climbers are on their way, on the card and at the end of the list. */
export const ClimbersSkeleton = memo(function ClimbersSkeleton() {
  const { systemColors } = useTheme();
  const block = { backgroundColor: systemColors.fill };
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="climbers-skeleton">
      {ROWS.map((row) => (
        <View key={row} style={styles.row}>
          <View style={[styles.avatar, block]} />
          <View style={styles.lines}>
            <View style={[styles.shortLine, block]} />
            <View style={[styles.longLine, block]} />
          </View>
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    height: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    opacity: 0.55,
  },
  lines: {
    flex: 1,
    gap: spacing[2],
  },
  shortLine: {
    width: '45%',
    height: 14,
    borderRadius: borderRadius.full,
    opacity: 0.55,
  },
  longLine: {
    width: '80%',
    height: 14,
    borderRadius: borderRadius.full,
    opacity: 0.55,
  },
});
