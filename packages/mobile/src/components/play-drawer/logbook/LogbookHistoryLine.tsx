import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

const GLYPH_SIZE = 16;

type LogbookHistoryLineProps = {
  /** Nothing asked of the network will land. */
  offline: boolean;
  /** Runs the climb's fetch again. */
  onRetry: () => void;
};

/**
 * Says that the climb's older logs have not loaded and will not on their own.
 * Either the phone is waiting on signal, or the fetch failed (a server error, a
 * rate limit, an expired session): only then does it offer a tap to try again.
 */
export function LogbookHistoryLine({ offline, onRetry }: LogbookHistoryLineProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  if (offline) {
    return (
      <Text variant="subheadline" color={systemColors.secondaryLabel}>
        {t('mobile.logbook.offlineEarlier')}
      </Text>
    );
  }
  const retryLabel = t('mobile.logbook.loadFailedRetry');
  return (
    <PressableSurface
      onPress={onRetry}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={retryLabel}
      style={styles.retry}
    >
      <Icon name="refresh" size={GLYPH_SIZE} color={systemColors.secondaryLabel} />
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.label}>
        {retryLabel}
      </Text>
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  retry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minHeight: 44,
  },
  label: {
    flex: 1,
  },
});
