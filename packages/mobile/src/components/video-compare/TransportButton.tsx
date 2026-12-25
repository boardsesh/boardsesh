import { StyleSheet, View } from 'react-native';
import { Icon } from '../Icon';
import type { IconName } from '../icon-map';
import { LargeContentViewer } from '../LargeContentViewer';
import { PressableSurface } from '../PressableSurface';
import { storyColors } from '../story-player/story-palette';

/** A round target with a glyph in it. A selected one is violet with a dot under it. */
export function TransportButton({
  icon,
  size = 22,
  target = 44,
  label,
  selected,
  disabled,
  onPress,
}: {
  icon: IconName;
  size?: number;
  target?: number;
  label: string;
  selected?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <PressableSurface
      onPress={onPress}
      disabled={disabled}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      style={[styles.button, { width: target, height: target }]}
    >
      <LargeContentViewer title={label} onActivate={disabled ? undefined : onPress}>
        <Icon
          name={icon}
          size={size}
          weight="medium"
          color={selected ? storyColors.accent : storyColors.label}
          maxFontSizeMultiplier={1}
        />
      </LargeContentViewer>
      {selected ? <View style={styles.selectedDot} /> : null}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
  selectedDot: {
    position: 'absolute',
    bottom: 4,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: storyColors.accent,
  },
});
