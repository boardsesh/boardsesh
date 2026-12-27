import { StyleSheet } from 'react-native';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';

type EditorIconButtonProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
};

/** A button without words, always as large as a thumb. */
export function EditorIconButton({ icon, label, onPress }: EditorIconButtonProps) {
  return (
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.button}
    >
      <Icon name={icon} size={22} weight="medium" color={storyColors.label} maxFontSizeMultiplier={1} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
