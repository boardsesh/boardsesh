import { StyleSheet } from 'react-native';
import { hapticSelection } from '../../lib/haptics';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';

type AddVideoButtonProps = { label: string; isPicking: boolean; onPress: () => void };

/** The + beside Beta Videos. */
export function AddVideoButton({ label, isPicking, onPress }: AddVideoButtonProps) {
  const { brandColors, systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={() => {
        hapticSelection();
        onPress();
      }}
      disabled={isPicking}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [styles.button, pressed && { backgroundColor: `${brandColors.primary}1A` }]}
    >
      {isPicking ? <ActivityIndicator size="small" /> : <Icon name="add" size={22} color={systemColors.accent} />}
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 32,
    height: 32,
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
