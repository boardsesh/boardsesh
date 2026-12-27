import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { storyColors as colors } from '../story-player/story-palette';
import { Bar } from './ReviewSkeleton';

/** The day of the piles under it. Null keeps its place until the videos say when they were filmed. */
export function DayHeading({ day }: { day: string | null }) {
  return (
    <View
      style={styles.day}
      accessibilityElementsHidden={day === null}
      importantForAccessibility={day === null ? 'no-hide-descendants' : 'auto'}
      testID="review-day"
    >
      {day === null ? (
        <Bar variant="title3" width={180} />
      ) : (
        <Text variant="title3" emphasized accessibilityRole="header" color={colors.label}>
          {day}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  day: { marginTop: spacing[6], paddingHorizontal: spacing[1] },
});
