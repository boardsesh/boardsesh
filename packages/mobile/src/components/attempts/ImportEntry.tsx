import { useTranslation } from 'react-i18next';
import { PostHogMaskView } from 'posthog-react-native';
import { StyleSheet } from 'react-native';
import { useArchive } from '../../lib/attempts/use-archive';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import type { IconName } from '../icon-map';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { openReview, useReviewSummary } from './open-review';

export function ImportEntry() {
  const archive = useArchive();
  const { count, isWaiting } = useReviewSummary(archive);
  const { t } = useTranslation('video');
  if (!archive) {
    return null;
  }
  return (
    <PostHogMaskView>
      <EntryRow
        icon="video"
        label={t('attempts.import')}
        onPress={() => openReview(archive, 'add', 'logbook')}
        testID="import-logbook-videos"
      />
      {isWaiting ? (
        <EntryRow
          icon="queue"
          label={count ? t('bulk.resume', { number: count }) : t('bulk.title')}
          onPress={() => openReview(archive, 'resume', 'logbook')}
          testID="review-logbook-videos"
        />
      ) : null}
    </PostHogMaskView>
  );
}

type EntryRowProps = { icon: IconName; label: string; onPress: () => void; testID: string };

function EntryRow({ icon, label, onPress, testID }: EntryRowProps) {
  const { brandColors } = useTheme();
  return (
    <PressableSurface
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
    >
      <Icon name={icon} size={20} color={brandColors.primary} />
      <Text variant="subheadline" color={brandColors.primary} style={styles.label}>
        {label}
      </Text>
      <NavigationChevron size={15} color={brandColors.primary} />
    </PressableSurface>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, paddingHorizontal: spacing[4], gap: spacing[2], flexDirection: 'row', alignItems: 'center' },
  label: { fontWeight: '600', flexShrink: 1 },
});
