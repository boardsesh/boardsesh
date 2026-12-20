import { memo } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { LOGBOOK_PREVIEW_ROWS } from '../../lib/profile-summary/previews';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { type IconName } from '../icon-map';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { ShelfHeader } from '../ShelfHeader';
import { Text } from '../Text';
import { ProfileGradePill } from './ProfileGradePill';
import { useProfileFormat } from './use-profile-format';

export type LogbookPreviewStatus = 'flash' | 'send' | 'attempt';

/** A thin projection of a logbook tick: what the preview row draws. */
export type LogbookPreviewEntry = {
  key: string;
  climbName: string | null;
  /** The effective grade id; null when ungraded. */
  difficulty: number | null;
  boardType: string;
  status: LogbookPreviewStatus;
  attemptCount: number;
  /** Local date, `YYYY-MM-DD`. */
  date: string;
};

export type LogbookPreviewCardProps = {
  /** Newest first. The card shows the first three. */
  entries: readonly LogbookPreviewEntry[];
  /** Leave out to drop See all. */
  onSeeAll?: () => void;
};

// Shape first, as the Logbook does: bolt, tick, open ring.
const STATUS_ICON: Record<LogbookPreviewStatus, IconName> = {
  flash: 'flash',
  send: 'tick.outline',
  attempt: 'circle',
};

export const LogbookPreviewCard = memo(function LogbookPreviewCard({ entries, onSeeAll }: LogbookPreviewCardProps) {
  const { brandColors, systemColors } = useTheme();
  const { t, grade, shortDate } = useProfileFormat();
  if (entries.length === 0) {
    return null;
  }
  // The Logbook row's colours, so the preview and the full list read the same.
  const statusColor: Record<LogbookPreviewStatus, ColorValue> = {
    flash: brandColors.warning,
    send: brandColors.success,
    attempt: systemColors.secondaryLabel,
  };
  // The Logbook's own status words, so a status reads the same here as on its row there.
  const statusLabel: Record<LogbookPreviewStatus, string> = {
    flash: t('mobile.logbook.status.flash'),
    send: t('mobile.logbook.status.send'),
    attempt: t('mobile.logbook.status.attempt'),
  };
  return (
    <View>
      <ShelfHeader
        title={t('mobile.profileSummary.logbook.title')}
        action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      />
      <View style={styles.list}>
        <InsetGroupedList separatorInset="regular">
          {entries.slice(0, LOGBOOK_PREVIEW_ROWS).map((entry) => {
            const gradeLabel = grade(
              entry.difficulty === null ? null : { difficulty: entry.difficulty, boardType: entry.boardType },
            );
            const date = shortDate(entry.date);
            const meta =
              entry.status === 'flash'
                ? t('mobile.profileSummary.logbook.metaFlash', { date })
                : t('mobile.profileSummary.logbook.metaTries', { count: Math.max(1, entry.attemptCount), date });
            const name = entry.climbName ?? t('mobile.profileSummary.topSends.untitled');
            return (
              <View
                key={entry.key}
                style={insetGroupedRowStyles.row}
                accessible
                accessibilityLabel={[statusLabel[entry.status], name, gradeLabel, meta].filter(Boolean).join(', ')}
              >
                <View style={insetGroupedRowStyles.leading}>
                  <Icon name={STATUS_ICON[entry.status]} size={22} color={statusColor[entry.status]} />
                </View>
                <View style={insetGroupedRowStyles.text}>
                  <Text variant="body" numberOfLines={1}>
                    {name}
                  </Text>
                  <Text variant="footnote" tone="secondary" numberOfLines={1}>
                    {meta}
                  </Text>
                </View>
                {gradeLabel ? <ProfileGradePill grade={gradeLabel} /> : null}
              </View>
            );
          })}
        </InsetGroupedList>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  list: { marginHorizontal: spacing[4], marginTop: spacing[2] },
});
