import type { ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { isLargeText } from '../attempts/review-metrics';
import { Icon } from '../Icon';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type DetailRowProps = {
  leading: ReactNode;
  answer: string;
  note?: string;
  /** Nobody has answered it. It can stay that way. */
  isMissing?: boolean;
  /** Which sends it is about, when there are more rows. */
  about?: string | null;
  /** All of it in words. */
  label: string;
  /** Null when there is nothing to change. */
  onPress: (() => void) | null;
  testID: string;
};

/** One answer about what is posted. What it is about is for its picture to say. */
export function DetailRow({ leading, answer, note, isMissing = false, about, label, onPress, testID }: DetailRowProps) {
  // At the largest sizes one line holds a name and a half, and the stills alone can look the same.
  const aboutLines = isLargeText(useWindowDimensions().fontScale) ? 4 : 1;
  const spoken = note ? `${label}, ${note}` : label;
  const content = (
    <>
      {leading}
      <View style={styles.words}>
        <View style={styles.line}>
          {isMissing ? <Icon name="warning" size={17} color={storyColors.label} /> : null}
          <Text variant="body" color={storyColors.label} style={styles.answer}>
            {answer}
          </Text>
        </View>
        {about ? (
          <Text variant="subheadline" color={storyColors.secondaryLabel} numberOfLines={aboutLines}>
            {about}
          </Text>
        ) : null}
        {note ? (
          <Text variant="footnote" color={storyColors.secondaryLabel}>
            {note}
          </Text>
        ) : null}
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View style={insetGroupedRowStyles.row} accessible accessibilityLabel={spoken} testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      style={insetGroupedRowStyles.row}
      testID={testID}
    >
      {content}
      <NavigationChevron color={storyColors.tertiaryLabel} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  words: { flex: 1, minWidth: 0, gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  answer: { flexShrink: 1 },
});
