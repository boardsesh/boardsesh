import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';

type EditPillProps = Pick<
  ComponentProps<typeof PressableSurface>,
  'accessibilityLabel' | 'accessibilityRole' | 'accessibilityState'
> & { icon: IconName; words: string; onPress: () => void };

/** One thing to change about a video, under it. */
export const EditPill = ({ icon, words, onPress, ...accessibility }: EditPillProps) => (
  <PressableSurface
    onPress={onPress}
    feedback="opacity"
    accessibilityRole="button"
    accessibilityLabel={words}
    {...accessibility}
    style={styles.pill}
  >
    <Icon name={icon} size={16} color={storyColors.label} />
    {/* Stops growing where the length beside it does. */}
    <CompareText variant="subheadline" color={storyColors.label}>
      {words}
    </CompareText>
  </PressableSurface>
);

const styles = StyleSheet.create({
  pill: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    borderRadius: 22,
    backgroundColor: storyColors.chromeFill,
  },
});
