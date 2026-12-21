import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Text } from './Text';
import { climbChipStyles } from './DraftChip';
import { formatProjectGrade } from '@boardsesh/play-view';
import { useTheme } from '../providers/theme-provider';

type ProjectChipProps = {
  grade?: string;
  /** Spacing from the neighbour it sits beside; the chip itself carries none. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

// Keep the project marker until the first send, even with an attempt grade.
export const ProjectChip = React.memo(function ProjectChip({
  grade,
  style,
  testID = 'climb-project-chip',
}: ProjectChipProps) {
  const { t } = useTranslation('climbs');
  const { systemColors } = useTheme();
  const label = formatProjectGrade(t('mobile.project.chip'), grade);

  return (
    <View
      style={[climbChipStyles.chip, { backgroundColor: systemColors.fill }, style]}
      accessibilityRole="text"
      accessibilityLabel={label}
      testID={testID}
    >
      <Text variant="caption2" numberOfLines={1} color={systemColors.secondaryLabel}>
        {label}
      </Text>
    </View>
  );
});
