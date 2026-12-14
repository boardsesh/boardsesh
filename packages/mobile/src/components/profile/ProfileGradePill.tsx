import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { readableTextColor } from '@boardsesh/board-constants/readable-text-color';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { LiveGradeChip } from '../live-sessions/LiveBadges';
import { Text } from '../Text';

export type ProfileGradePillProps = { grade: string; size?: 'small' | 'large' };

/** The grade's colour as the fill, black or white ink by contrast. Never shrinks, so a grade is never cut. */
export const ProfileGradePill = memo(function ProfileGradePill({ grade, size = 'small' }: ProfileGradePillProps) {
  if (size === 'small') {
    return <LiveGradeChip rawGrade={grade} label={grade} />;
  }
  const fill = getGradeColor(grade) ?? DEFAULT_GRADE_COLOR;
  return (
    <View style={[styles.large, { backgroundColor: fill }]}>
      <Text variant="title3" emphasized color={readableTextColor(fill)} maxFontSizeMultiplier={1.5}>
        {grade}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  large: {
    flexShrink: 0,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing[2],
    paddingVertical: 1,
    borderRadius: borderRadius.md,
  },
});
