import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ART_SLOTS } from '../art-slot';

/** The last row of a Home shelf of climbs, its text in line with the names above it. */
export const HomeSeeAllRow = memo(function HomeSeeAllRow({
  label,
  accessibilityLabel = label,
  onPress,
  testID,
}: {
  label: string;
  /** Where one section has more than one of these, what a screen reader says. */
  accessibilityLabel?: string;
  onPress: () => void;
  testID: string;
}) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      rippleColor={systemColors.label as string}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={insetGroupedRowStyles.row}
      testID={testID}
    >
      <View style={styles.leading}>
        <Icon name="queue" size={20} color={systemColors.secondaryLabel} />
      </View>
      <Text variant="body" color={systemColors.label} style={insetGroupedRowStyles.text}>
        {label}
      </Text>
      <NavigationChevron />
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  leading: {
    width: ART_SLOTS.large.width,
    flexShrink: 0,
    alignItems: 'center',
  },
});
