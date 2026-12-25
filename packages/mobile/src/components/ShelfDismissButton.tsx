import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTheme } from '../providers/theme-provider';
import { spacing } from '../theme/tokens';
import { Icon } from './Icon';
import { PressableSurface } from './PressableSurface';

/** The ✕ trailing a shelf's header: hides the shelf. The label says which one. */
export const ShelfDismissButton = memo(function ShelfDismissButton({
  accessibilityLabel,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  onPress: () => void;
  testID?: string;
}) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={14}
      style={styles.close}
      testID={testID}
    >
      <Icon name="close" size={16} color={systemColors.secondaryLabel} />
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  close: { padding: spacing[1] },
});
