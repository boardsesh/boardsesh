import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';

type CompSetupScreenStateProps = {
  /** True while the first read is in flight. */
  loading: boolean;
  /** The read failed (not "no comp"): offer a retry. */
  failed: boolean;
  onRetry: () => void;
};

/**
 * The body of a setup screen with no comp to show: a spinner on the first read,
 * a retry after a failure, otherwise "isn't available" (gone, not staff, or the
 * flag is off, which the server masks the same way).
 */
export function CompSetupScreenState({ loading, failed, onRetry }: CompSetupScreenStateProps) {
  const { t } = useTranslation('comps');
  const { systemColors } = useTheme();
  const router = useRouter();
  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
        <ActivityIndicator size="large" accessibilityLabel={t('states.loading')} />
      </View>
    );
  }
  return (
    <View style={[styles.centered, { backgroundColor: systemColors.background }]}>
      <EmptyState
        size="screen"
        icon="error"
        title={failed ? t('states.loadError') : t('states.notFound')}
        body={failed ? undefined : t('states.notFoundBody')}
      />
      <Button
        title={failed ? t('states.retry') : t('states.back')}
        variant="outlined"
        onPress={failed ? onRetry : () => router.back()}
        style={styles.button}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[8] },
  button: { marginTop: spacing[4] },
});
