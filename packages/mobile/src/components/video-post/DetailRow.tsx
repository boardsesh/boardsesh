import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spokenSize } from '../../lib/climb-videos/video-place';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { insetGroupedRowStyles } from '../InsetGroupedList';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type DetailRowProps = {
  icon: IconName;
  title: string;
  about?: string;
  value?: string;
  /** Nobody has answered it. It can stay that way. */
  isMissing?: boolean;
  /** Null when there is nothing to change. */
  onPress: (() => void) | null;
  testID: string;
};

/** One thing about what is posted, with its answer at the end. */
export function DetailRow({ icon, title, about, value, isMissing = false, onPress, testID }: DetailRowProps) {
  const { t } = useTranslation('video');
  const content = (
    <>
      <View style={styles.icon}>
        <Icon name={icon} size={22} color={storyColors.label} />
      </View>
      <View style={styles.words}>
        <View style={styles.line}>
          <Text variant="body" color={storyColors.label} style={styles.title}>
            {title}
          </Text>
          {value ? (
            <View style={styles.value}>
              {isMissing ? <Icon name="warning" size={16} color={storyColors.label} /> : null}
              <Text variant="body" color={storyColors.secondaryLabel} style={styles.answer}>
                {value}
              </Text>
            </View>
          ) : null}
        </View>
        {about ? (
          <Text variant="subheadline" color={storyColors.secondaryLabel}>
            {about}
          </Text>
        ) : null}
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View style={insetGroupedRowStyles.row} accessible testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[title, value && spokenSize(value, t), about].filter(Boolean).join(', ')}
      style={insetGroupedRowStyles.row}
      testID={testID}
    >
      {content}
      <NavigationChevron color={storyColors.tertiaryLabel} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  icon: { width: 36, alignItems: 'center' },
  words: { flex: 1, minWidth: 0, gap: 2 },
  // A long gym goes under the question instead of squeezing it.
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing[3], rowGap: 2 },
  title: { flexGrow: 1 },
  value: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], maxWidth: '100%' },
  answer: { flexShrink: 1 },
});
