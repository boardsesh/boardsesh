import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbTimeline } from '@boardsesh/profile-stats';
import { Text } from '../../Text';
import { LogbookHistoryLine } from './LogbookHistoryLine';
import { LogbookTriesChart } from './LogbookTriesChart';
import { formatProjectHeadline, formatProjectSummary } from './project-lines';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';

/** Why the climb's older logs are missing, and the way to ask again. */
export type MissingHistory = { offline: boolean; onRetry: () => void };

type LogbookProjectHeaderProps = {
  timeline: ClimbTimeline<LogbookEntry>;
  /** Null when the whole history is here, or on its way. */
  missingHistory: MissingHistory | null;
};

/** The project over its days: how it went, how long it took, and the shape of it. */
export const LogbookProjectHeader = memo(function LogbookProjectHeader({
  timeline,
  missingHistory,
}: LogbookProjectHeaderProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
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
      {missingHistory ? <LogbookHistoryLine offline={missingHistory.offline} onRetry={missingHistory.onRetry} /> : null}
      <LogbookTriesChart timeline={timeline} />
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    gap: spacing[1],
    paddingBottom: spacing[2],
  },
});
