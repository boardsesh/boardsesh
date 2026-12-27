import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { spacing } from '../../theme/tokens';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';

type EditorChipProps = {
  label: string;
  /** Such as a sample of a colour. */
  leading?: ReactNode;
  /** One of a few that go together: this is the one in use. */
  isPicked: boolean;
  onPress: () => void;
};

/** One of a few to pick from, in a row that scrolls. It grows with its words. */
export function EditorChip({ label, leading, isPicked, onPress }: EditorChipProps) {
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: isPicked }}
      style={[styles.chip, isPicked ? styles.picked : null]}
    >
      {leading}
      <CompareText variant="subheadline" color={isPicked ? storyColors.onFill : storyColors.label} numberOfLines={1}>
        {label}
      </CompareText>
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[4],
    borderRadius: 22,
    backgroundColor: storyColors.chromeFill,
  },
  picked: { backgroundColor: storyColors.fill },
});
