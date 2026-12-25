import type { ReactNode } from 'react';
import { StyleSheet, type AccessibilityState } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';
import { CompareText } from '../video-compare/CompareText';

type EditorChipProps = {
  label: string;
  /** What a screen reader says, when the label is too short for that. */
  spoken?: string;
  icon?: IconName;
  /** Instead of an icon, such as a sample of a colour. */
  leading?: ReactNode;
  /** One of a few that go together: this is the one in use. */
  isPicked?: boolean;
  /** It is on the video already. */
  isOn?: boolean;
  disabled?: boolean;
  onPress: () => void;
};

const stateOf = ({ isPicked, isOn }: Pick<EditorChipProps, 'isPicked' | 'isOn'>): AccessibilityState => {
  if (isPicked !== undefined) {
    return { checked: isPicked };
  }
  return isOn === undefined ? {} : { selected: isOn };
};

/** A button in the rows under the video. It grows with its words, and its row scrolls. */
export function EditorChip({
  label,
  spoken = label,
  icon,
  leading,
  isPicked,
  isOn,
  disabled,
  onPress,
}: EditorChipProps) {
  const ink = isPicked ? storyColors.onFill : storyColors.label;
  const drawn = isOn ? 'check.small' : icon;
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole={isPicked === undefined ? 'button' : 'radio'}
      accessibilityLabel={spoken}
      accessibilityState={stateOf({ isPicked, isOn })}
      style={[styles.chip, isPicked ? styles.picked : null, disabled ? styles.disabled : null]}
    >
      {leading}
      {drawn ? <Icon name={drawn} size={16} color={ink} maxFontSizeMultiplier={1} /> : null}
      <CompareText variant="subheadline" color={ink} numberOfLines={1}>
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
  disabled: { opacity: 0.4 },
});
