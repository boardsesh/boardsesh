import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';

/** The ✕ trailing a climber's "New here?" header: hides the shelf for that gym, here and on every other surface. */
export const GymPicksDismissButton = memo(function GymPicksDismissButton({
  onPress,
  testID,
}: {
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('mobile.gymPicks.dismissAria')}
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
