import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { formatRelativeTime } from '../../lib/format-relative-time';
import type { ClimbVideoReport } from '../../lib/video-post/climb-video-report-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';

type ReportLinesProps = {
  report: Pick<ClimbVideoReport, 'note' | 'reporter' | 'createdAt'>;
  /** In the words it was sent with. */
  reason: string;
  /** What an admin did about it. Null while it waits. */
  outcome: string | null;
};

/** One report in a queue. Who reported is for admins only, and whoever it is about never hears it. */
export function ReportLines({ report: { note, reporter, createdAt }, reason, outcome }: ReportLinesProps) {
  const { t } = useTranslation('video');
  const { systemColors } = useTheme();
  const who = reporter ? reporter.displayName?.trim() || t('compare.climber') : t('review.deletedAccount');
  const about = [who, formatRelativeTime(createdAt), outcome];
  return (
    <View style={styles.report} accessible>
      <Text variant="subheadline">{reason}</Text>
      {note ? <Text>{note}</Text> : null}
      <Text variant="caption1" color={systemColors.secondaryLabel}>
        {about.filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ report: { gap: spacing[1] } });
