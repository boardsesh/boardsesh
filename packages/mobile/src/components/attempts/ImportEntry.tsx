import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { StyleSheet } from 'react-native';
import { useArchive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { openReview, useReviewSummary } from './open-review';

export function ImportEntry() {
  const archive = useArchive();
  const { count } = useReviewSummary(archive);
  const { t } = useTranslation('video');
  const { brandColors } = useTheme();
  if (!archive) {
    return null;
  }
  const label = count ? t('bulk.resume', { number: count }) : t('attempts.import');
  return (
    <PostHogMaskView>
      <PressableSurface
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => openReview(archive, count ? 'resume' : 'add')}
        testID="import-logbook-videos"
      >
        <Icon name="video" size={20} color={brandColors.primary} />
        <Text variant="subheadline" color={brandColors.primary} style={styles.label}>
          {label}
        </Text>
        <Icon name="chevron.right" size={15} color={brandColors.primary} />
      </PressableSurface>
    </PostHogMaskView>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, paddingHorizontal: spacing[4], gap: spacing[2], flexDirection: 'row', alignItems: 'center' },
  label: { fontWeight: '600', flexShrink: 1 },
});
