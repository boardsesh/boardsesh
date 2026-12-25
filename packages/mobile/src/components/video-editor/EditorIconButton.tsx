import { StyleSheet } from 'react-native';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';

type EditorIconButtonProps = {
  icon: IconName;
  label: string;
  disabled?: boolean;
  isDestructive?: boolean;
  onPress: () => void;
};

/** A button without words, always as large as a thumb. */
export function EditorIconButton({ icon, label, disabled, isDestructive, onPress }: EditorIconButtonProps) {
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.button, disabled ? styles.disabled : null]}
    >
      <Icon
        name={icon}
        size={22}
        weight="medium"
        color={isDestructive ? storyColors.error : storyColors.label}
        maxFontSizeMultiplier={1}
      />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.35 },
});
