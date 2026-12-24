import { memo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbTimeline } from '@boardsesh/profile-stats';
import { Text } from '../../Text';
import { LogbookHistoryLine } from './LogbookHistoryLine';
import { LogbookTriesChart } from './LogbookTriesChart';
import { formatProjectHeadline, formatProjectSummary } from './project-lines';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

/** Whether every log on the climb is here. If not, whether they are on their way or need the climber. */
export type ProjectHistory =
  | { kind: 'complete' }
  | { kind: 'loading' }
  | { kind: 'missing'; offline: boolean; onRetry: () => void };

type LogbookProjectHeaderProps = {
  timeline: ClimbTimeline<LogbookEntry>;
  history: ProjectHistory;
};

/**
 * The project over its days: how it went, how long it took, and the shape of it.
 * Told only from the whole history. From part of it "Sent on day 1" can really
 * be day 14, so until then a quiet line says what is missing instead.
 */
export const LogbookProjectHeader = memo(function LogbookProjectHeader({
  timeline,
  history,
}: LogbookProjectHeaderProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  if (history.kind === 'missing') {
    return (
      <View style={styles.header}>
        <LogbookHistoryLine offline={history.offline} onRetry={history.onRetry} />
      </View>
    );
  }
  if (history.kind === 'loading') {
    return (
      <View style={[styles.header, styles.loading]}>
        <ActivityIndicator size="small" color={systemColors.secondaryLabel} />
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.loadingText}>
          {t('mobile.logbook.project.loading')}
        </Text>
      </View>
    );
  }
  const summary = formatProjectSummary(timeline, t);
  return (
    <View style={styles.header}>
      {timeline.days.length > 0 ? (
        <Text emphasized variant="title1" accessibilityRole="header">
          {formatProjectHeadline(timeline, t)}
        </Text>
      ) : null}
      {summary ? (
        <Text variant="subheadline" color={systemColors.secondaryLabel}>
          {summary}
        </Text>
      ) : null}
      <LogbookTriesChart timeline={timeline} />
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    gap: spacing[1],
    paddingBottom: spacing[2],
  },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  loadingText: {
    flex: 1,
  },
});
